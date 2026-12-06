use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

use crate::error::AppError;
use crate::export::markdown_ops::SplitSection;
use crate::export::pandoc::{detect_pandoc, PandocInfo};
use crate::export::{
    export_merged_markdown, export_single_document, run_batch_export, split_and_write_markdown,
    BatchExportRequest, ExportItemOutcome, ExportSingleRequest, ExportSummary,
};
use crate::fs::dashboard::{build_project_dashboard, DashboardCard};
use crate::fs::settings::{self, AppSettings};
use crate::fs::tree::{scan_project_folder, ProjectTree};
use crate::fs::watcher::WatcherState;
use crate::fs::{create_new_file, read_file_content, write_file_atomic, FileData};
use crate::render::{self, RenderResult};
use crate::tex::detect::{detect_tex_installation, TexDetectionResult};
use crate::tex::render::{render_tex_batch, TexCacheState, TexRenderItem, TexRenderOutput};

const BUNDLED_SAMPLE_MD: &str = include_str!("../../sample.md");
const BUNDLED_CHANGELOG_MD: &str = include_str!("../../CHANGELOG.md");
const BUNDLED_CREDITS_MD: &str = include_str!("../../CREDITS.md");

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub authors: String,
    pub license: String,
    pub description: String,
    pub release_notes: String,
    pub credits: String,
    pub os: String,
    pub arch: String,
    pub webview_version: String,
}

/// Returns application metadata, release notes, and open-source credits.
#[tauri::command]
pub fn get_app_info() -> AppInfo {
    AppInfo {
        name: "MarkdownLab".to_owned(),
        version: env!("CARGO_PKG_VERSION").to_owned(),
        authors: env!("CARGO_PKG_AUTHORS").to_owned(),
        license: env!("CARGO_PKG_LICENSE").to_owned(),
        description: env!("CARGO_PKG_DESCRIPTION").to_owned(),
        release_notes: BUNDLED_CHANGELOG_MD.to_owned(),
        credits: BUNDLED_CREDITS_MD.to_owned(),
        os: match std::env::consts::OS {
            "windows" => "Windows".to_owned(),
            "macos" => "macOS".to_owned(),
            "linux" => "Linux".to_owned(),
            other => other.to_owned(),
        },
        arch: std::env::consts::ARCH.to_owned(),
        webview_version: tauri::webview_version().unwrap_or_else(|_| "Unavailable".to_owned()),
    }
}

/// Cached TeX detection state populated at startup or on manual rescan.
pub struct TexDetectionState {
    inner: Mutex<Option<TexDetectionResult>>,
}

impl Default for TexDetectionState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }
}

impl TexDetectionState {
    fn get_or_detect(&self) -> TexDetectionResult {
        if let Ok(guard) = self.inner.lock() {
            if let Some(ref existing) = *guard {
                return existing.clone();
            }
        }
        let detected = detect_tex_installation();
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some(detected.clone());
        }
        detected
    }

    fn refresh(&self) -> TexDetectionResult {
        let detected = detect_tex_installation();
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some(detected.clone());
        }
        detected
    }
}

/// Renders Markdown to HTML on a blocking worker thread so the UI never stalls.
#[tauri::command]
pub async fn render_markdown(markdown: String) -> Result<RenderResult, AppError> {
    tokio::task::spawn_blocking(move || render::render_markdown(&markdown))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

/// Reads a Markdown file from disk.
#[tauri::command]
pub async fn read_markdown_file(path: String) -> Result<FileData, AppError> {
    read_file_content(&path).await
}

/// Writes a Markdown file to disk using a temp-file + rename atomic save.
#[tauri::command]
pub async fn write_markdown_file(
    path: String,
    content: String,
    watcher: State<'_, WatcherState>,
) -> Result<FileData, AppError> {
    watcher.mark_self_write(Path::new(&path));
    write_file_atomic(&path, &content).await
}

/// Creates a new Markdown file on disk if it does not already exist.
#[tauri::command]
pub async fn create_markdown_file(
    path: String,
    content: String,
    watcher: State<'_, WatcherState>,
) -> Result<FileData, AppError> {
    watcher.mark_self_write(Path::new(&path));
    create_new_file(&path, &content).await
}

/// Returns the bundled sample Markdown document.
#[tauri::command]
pub fn get_sample_markdown() -> String {
    BUNDLED_SAMPLE_MD.to_owned()
}

/// Scans a project folder off-thread for `.md`, `.markdown`, and `.mdx` files.
#[tauri::command]
pub async fn scan_project(root_path: String) -> Result<ProjectTree, AppError> {
    tokio::task::spawn_blocking(move || scan_project_folder(&root_path))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

/// Builds project dashboard cards (title, modified timestamp, word count, excerpt) off-thread.
#[tauri::command]
pub async fn get_project_dashboard(root_path: String) -> Result<Vec<DashboardCard>, AppError> {
    tokio::task::spawn_blocking(move || build_project_dashboard(&root_path))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

/// Updates active filesystem watches for the current project root and open tabs.
#[tauri::command]
pub fn update_watches(
    app: AppHandle,
    watcher: State<'_, WatcherState>,
    project_root: Option<String>,
    open_files: Vec<String>,
) -> Result<(), AppError> {
    watcher.update_watches(app, project_root, open_files)
}

/// Loads persisted application settings and recent project sessions.
#[tauri::command]
pub async fn get_settings() -> Result<AppSettings, AppError> {
    settings::load_settings().await
}

/// Saves application settings and recent project sessions to the OS config directory.
#[tauri::command]
pub async fn save_settings(settings: AppSettings) -> Result<(), AppError> {
    settings::save_settings(&settings).await
}

/// Returns the path to the JSON settings file on disk.
#[tauri::command]
pub fn get_settings_path() -> Result<String, AppError> {
    Ok(settings::settings_file_path()?
        .to_string_lossy()
        .into_owned())
}

/// Returns detected local TeX engines (`xelatex`, `pdflatex`, `latex`, `dvisvgm`).
#[tauri::command]
pub async fn detect_tex(
    tex_state: State<'_, TexDetectionState>,
    force_rescan: bool,
) -> Result<TexDetectionResult, AppError> {
    let detected = if force_rescan {
        tex_state.refresh()
    } else {
        tex_state.get_or_detect()
    };
    Ok(detected)
}

/// Renders a batch of math expressions via native TeX + `dvisvgm` with SHA-256 SVG caching.
#[tauri::command]
pub async fn render_tex_expressions(
    tex_state: State<'_, TexDetectionState>,
    tex_cache: State<'_, TexCacheState>,
    items: Vec<TexRenderItem>,
    macros: String,
    preamble: String,
) -> Result<Vec<TexRenderOutput>, AppError> {
    let detection = tex_state.get_or_detect();
    Ok(render_tex_batch(&detection, &tex_cache, items, &macros, &preamble).await)
}

/// Clears the cached native TeX SVGs from memory and disk.
#[tauri::command]
pub fn clear_tex_cache(tex_cache: State<'_, TexCacheState>) -> Result<usize, AppError> {
    tex_cache.clear_cache()
}

/// Closes the current application window immediately after dirty-state confirmation.
#[tauri::command]
pub fn force_close_window(window: tauri::WebviewWindow) -> Result<(), AppError> {
    window
        .destroy()
        .map_err(|err| AppError::Watch(format!("Failed to close window: {err}")))
}

/// Detects local `pandoc` and PDF engines on PATH and standard install folders.
#[tauri::command]
pub async fn get_pandoc_info() -> Result<PandocInfo, AppError> {
    tokio::task::spawn_blocking(detect_pandoc)
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))
}

/// Exports the active document to HTML, stripped Markdown, DOCX, or PDF.
#[tauri::command]
pub async fn export_single(req: ExportSingleRequest) -> Result<ExportItemOutcome, AppError> {
    let pandoc = tokio::task::spawn_blocking(detect_pandoc)
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?;
    export_single_document(req, &pandoc).await
}

/// Batch-exports selected files or a project folder to a target directory, preserving structure.
#[tauri::command]
pub async fn export_batch(
    app: AppHandle,
    req: BatchExportRequest,
) -> Result<ExportSummary, AppError> {
    run_batch_export(&app, req).await
}

/// Merges multiple Markdown files in chosen order into one file with an optional TOC.
#[tauri::command]
pub async fn merge_markdown_docs(
    files: Vec<String>,
    output_path: String,
    title: String,
    include_toc: bool,
) -> Result<ExportItemOutcome, AppError> {
    export_merged_markdown(files, output_path, title, include_toc).await
}

/// Splits a Markdown document at each H1 or H2 heading into numbered files in `output_dir`.
#[tauri::command]
pub async fn split_markdown_doc(
    source: String,
    split_level: u8,
    output_dir: String,
) -> Result<Vec<SplitSection>, AppError> {
    split_and_write_markdown(source, split_level, output_dir).await
}

/// Allows the asset protocol to read a directory at runtime (project roots,
/// document folders, and image-picker selections).
#[tauri::command]
pub fn allow_asset_directory(app: AppHandle, path: String) -> Result<(), AppError> {
    app.asset_protocol_scope()
        .allow_directory(Path::new(&path), true)
        .map_err(|err| {
            AppError::InvalidPath(format!("Could not allow asset directory {path}: {err}"))
        })
}

/// Opens the folder that contains `settings.json` in the OS file manager.
#[tauri::command]
pub fn open_settings_folder() -> Result<(), AppError> {
    let path = settings::settings_file_path()?;
    let folder = path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| path.clone());
    std::fs::create_dir_all(&folder)?;
    open_in_file_manager(&folder)
}

fn open_in_file_manager(path: &Path) -> Result<(), AppError> {
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = std::process::Command::new("explorer");
        cmd.arg(path);
        cmd
    };

    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = std::process::Command::new("open");
        cmd.arg(path);
        cmd
    };

    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(path);
        cmd
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|err| AppError::Watch(format!("Could not open folder: {err}")))
}

/// Copies an image into `<project>/assets` and returns the absolute destination path.
#[tauri::command]
pub async fn copy_asset_to_project(
    source_path: String,
    project_root: String,
) -> Result<String, AppError> {
    let source = PathBuf::from(&source_path);
    if !source.is_file() {
        return Err(AppError::InvalidPath(format!(
            "Image file not found: {source_path}"
        )));
    }

    let assets_dir = Path::new(&project_root).join("assets");
    tokio::fs::create_dir_all(&assets_dir).await?;

    let stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .map(sanitize_file_stem)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "image".to_owned());
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .map(sanitize_extension)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "png".to_owned());

    let target = unique_target(&assets_dir, &stem, &extension);
    tokio::fs::copy(&source, &target).await?;
    Ok(target.to_string_lossy().into_owned())
}

/// Writes a pasted/dropped image to `<root>/assets` and returns the absolute path.
#[tauri::command]
pub async fn save_pasted_image(
    root_path: String,
    bytes: Vec<u8>,
    extension: String,
) -> Result<String, AppError> {
    if bytes.is_empty() {
        return Err(AppError::InvalidPath("Pasted image was empty.".to_owned()));
    }

    let assets_dir = Path::new(&root_path).join("assets");
    tokio::fs::create_dir_all(&assets_dir).await?;

    let safe_extension = {
        let value = sanitize_extension(&extension);
        if value.is_empty() {
            "png".to_owned()
        } else {
            value
        }
    };
    let stem = format!("pasted-{}", now_millis());
    let target = unique_target(&assets_dir, &stem, &safe_extension);
    tokio::fs::write(&target, &bytes).await?;
    Ok(target.to_string_lossy().into_owned())
}

fn sanitize_file_stem(value: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    cleaned.trim_matches('-').to_ascii_lowercase()
}

fn sanitize_extension(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .take(10)
        .collect::<String>()
        .to_ascii_lowercase()
}

fn unique_target(directory: &Path, stem: &str, extension: &str) -> PathBuf {
    let first = directory.join(format!("{stem}.{extension}"));
    if !first.exists() {
        return first;
    }
    for index in 1..10_000 {
        let candidate = directory.join(format!("{stem}-{index}.{extension}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    directory.join(format!("{stem}-{}.{extension}", now_millis()))
}

fn now_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}
