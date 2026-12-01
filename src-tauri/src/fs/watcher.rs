use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::error::AppError;
use crate::fs::tree::{is_markdown_file, should_skip_dir_name};

const SELF_WRITE_GRACE: Duration = Duration::from_millis(1500);
const EVENT_DEBOUNCE: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalFileEvent {
    pub path: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTreeChangedEvent {
    pub root_path: String,
}

/// Manages active filesystem watches for the current project folder and loose open files.
pub struct WatcherState {
    inner: Mutex<Option<WatcherInstance>>,
    recent_self_writes: Arc<Mutex<HashMap<PathBuf, Instant>>>,
}

struct WatcherInstance {
    _watcher: RecommendedWatcher,
}

impl Default for WatcherState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(None),
            recent_self_writes: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl WatcherState {
    /// Marks a path as just written by MarkdownLab so self-saves don't trigger reload prompts.
    pub fn mark_self_write(&self, path: &Path) {
        let key = canonical_or_raw(path);
        if let Ok(mut map) = self.recent_self_writes.lock() {
            let now = Instant::now();
            map.retain(|_, ts| now.duration_since(*ts) < SELF_WRITE_GRACE * 2);
            map.insert(key, now);
        }
    }

    /// Replaces active watches with the given project root and/or standalone open file paths.
    pub fn update_watches(
        &self,
        app: AppHandle,
        project_root: Option<String>,
        open_files: Vec<String>,
    ) -> Result<(), AppError> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| AppError::Watch("Watcher lock poisoned".to_owned()))?;

        // Drop previous watcher before creating new one.
        *guard = None;

        let root_path_buf = project_root.as_ref().map(PathBuf::from);
        let watched_open_files: HashSet<PathBuf> = open_files
            .iter()
            .map(|p| canonical_or_raw(Path::new(p)))
            .collect();

        let self_writes = Arc::clone(&self.recent_self_writes);
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Event>();

        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<Event>| {
                if let Ok(event) = res {
                    let _ = tx.send(event);
                }
            },
            Config::default(),
        )
        .map_err(|e| AppError::Watch(e.to_string()))?;

        let mut watched_dirs = HashSet::new();

        if let Some(ref root) = root_path_buf {
            if root.is_dir() {
                watcher
                    .watch(root, RecursiveMode::Recursive)
                    .map_err(|e| AppError::Watch(e.to_string()))?;
                watched_dirs.insert(canonical_or_raw(root));
            }
        }

        for file_str in &open_files {
            let file_path = Path::new(file_str);
            let Some(parent) = file_path.parent() else {
                continue;
            };
            if !parent.is_dir() {
                continue;
            }
            if let Some(ref root) = root_path_buf {
                if file_path.starts_with(root) {
                    continue;
                }
            }
            let norm_parent = canonical_or_raw(parent);
            if watched_dirs.insert(norm_parent) {
                let _ = watcher.watch(parent, RecursiveMode::NonRecursive);
            }
        }

        let root_for_task = project_root;
        tauri::async_runtime::spawn(async move {
            let mut pending_files: HashMap<PathBuf, &'static str> = HashMap::new();
            let mut tree_dirty = false;

            while let Some(first) = rx.recv().await {
                process_notify_event(
                    &first,
                    &watched_open_files,
                    &self_writes,
                    &mut pending_files,
                    &mut tree_dirty,
                );

                tokio::time::sleep(EVENT_DEBOUNCE).await;
                while let Ok(more) = rx.try_recv() {
                    process_notify_event(
                        &more,
                        &watched_open_files,
                        &self_writes,
                        &mut pending_files,
                        &mut tree_dirty,
                    );
                }

                for (path, kind) in pending_files.drain() {
                    let _ = app.emit(
                        "fs:file-changed",
                        ExternalFileEvent {
                            path: path.to_string_lossy().into_owned(),
                            kind: kind.to_owned(),
                        },
                    );
                }

                if tree_dirty {
                    tree_dirty = false;
                    if let Some(ref root) = root_for_task {
                        let _ = app.emit(
                            "fs:tree-changed",
                            ProjectTreeChangedEvent {
                                root_path: root.clone(),
                            },
                        );
                    }
                }
            }
        });

        *guard = Some(WatcherInstance { _watcher: watcher });
        Ok(())
    }
}

fn process_notify_event(
    event: &Event,
    watched_open_files: &HashSet<PathBuf>,
    self_writes: &Arc<Mutex<HashMap<PathBuf, Instant>>>,
    pending_files: &mut HashMap<PathBuf, &'static str>,
    tree_dirty: &mut bool,
) {
    let kind_label = match event.kind {
        EventKind::Modify(_) => "modified",
        EventKind::Create(_) => "created",
        EventKind::Remove(_) => "removed",
        _ => return,
    };

    for path in &event.paths {
        if path_contains_skipped_dir(path) {
            continue;
        }
        let norm = canonical_or_raw(path);

        if is_recent_self_write(self_writes, &norm) {
            continue;
        }

        if is_markdown_file(path) {
            if kind_label == "created" || kind_label == "removed" {
                *tree_dirty = true;
            }
            if watched_open_files.contains(&norm) || watched_open_files.contains(path) {
                pending_files.insert(path.clone(), kind_label);
            }
        } else if path.is_dir() && (kind_label == "created" || kind_label == "removed") {
            *tree_dirty = true;
        }
    }
}

fn is_recent_self_write(
    self_writes: &Arc<Mutex<HashMap<PathBuf, Instant>>>,
    norm_path: &Path,
) -> bool {
    let Ok(map) = self_writes.lock() else {
        return false;
    };
    map.get(norm_path)
        .is_some_and(|ts| ts.elapsed() < SELF_WRITE_GRACE)
}

fn path_contains_skipped_dir(path: &Path) -> bool {
    path.components()
        .any(|c| c.as_os_str().to_str().is_some_and(should_skip_dir_name))
}

fn canonical_or_raw(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}
