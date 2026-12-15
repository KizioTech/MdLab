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
use crate::fs::project_config::{load_stylesheets, LoadedStylesheets};
use crate::fs::settings::{self, AppSettings};
use crate::fs::tree::{scan_project_folder, ProjectTree};
use crate::fs::watcher::WatcherState;
use crate::fs::{create_new_file, read_file_content, write_file_atomic, FileData};
use crate::render::{self, RenderResult};
use crate::tex::detect::{detect_tex_installation, TexDetectionResult};
use crate::tex::render::{render_tex_batch, TexCacheState, TexRenderItem, TexRenderOutput};
use mdlab_content::{
    check_document_images, collect_existing_document_ids, lint_document, list_document_templates,
    scaffold_document, validate_workspace, DocumentTemplateInfo, LintRuleConfig,
    ScaffoldDocumentRequest, ScaffoldedDocument, WorkspaceIssue, WorkspaceValidationOptions,
    WorkspaceValidationReport, DEFAULT_MAX_IMAGE_BYTES,
};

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

/// Queue of file paths supplied by the OS ("Open with", file association double-click, or CLI).
pub struct LaunchFilesState {
    inner: Mutex<Vec<String>>,
}

impl Default for LaunchFilesState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(Vec::new()),
        }
    }
}

impl LaunchFilesState {
    pub fn push_all(&self, paths: &[String]) {
        if paths.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.inner.lock() {
            for path in paths {
                if !guard
                    .iter()
                    .any(|existing| existing.eq_ignore_ascii_case(path))
                {
                    guard.push(path.clone());
                }
            }
        }
    }

    pub fn take_all(&self) -> Vec<String> {
        if let Ok(mut guard) = self.inner.lock() {
            return std::mem::take(&mut *guard);
        }
        Vec::new()
    }
}

/// Returns and clears any file paths passed when launching or activating the app.
#[tauri::command]
pub fn take_launch_files(launch_state: State<'_, LaunchFilesState>) -> Vec<String> {
    launch_state.take_all()
}

/// Extracts existing file paths from process arguments (skipping binary name and CLI flags).
pub fn extract_launch_files<S: AsRef<std::ffi::OsStr>>(
    args: &[S],
    cwd: Option<&Path>,
) -> Vec<String> {
    let mut results: Vec<String> = Vec::new();
    for raw_arg in args.iter().skip(1) {
        let Some(text) = raw_arg.as_ref().to_str() else {
            continue;
        };
        let trimmed = text.trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        // Ignore single-token slash switches like `/P` or `/UPDATE` when they aren't real files.
        let candidate = if trimmed.to_ascii_lowercase().starts_with("file://") {
            match decode_file_url(trimmed) {
                Some(path) => path,
                None => continue,
            }
        } else {
            let p = PathBuf::from(trimmed);
            if p.is_absolute() {
                p
            } else if let Some(base) = cwd {
                base.join(p)
            } else {
                p
            }
        };

        if !candidate.is_file() {
            continue;
        }

        let normalized = normalize_launch_path(&candidate);
        if !results
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(&normalized))
        {
            results.push(normalized);
        }
    }
    results
}

fn decode_file_url(url: &str) -> Option<PathBuf> {
    let rest = url.get(7..).or_else(|| url.strip_prefix("file://"))?;
    let mut stripped = rest;
    if let Some(prefix) = stripped.get(..9) {
        if prefix.eq_ignore_ascii_case("localhost") && stripped.as_bytes().get(9) == Some(&b'/') {
            stripped = &stripped[9..];
        }
    }
    let decoded = percent_decode_str(stripped);
    let mut path_str = decoded;
    if path_str.starts_with('/')
        && path_str.as_bytes().get(2) == Some(&b':')
        && path_str
            .as_bytes()
            .get(1)
            .is_some_and(u8::is_ascii_alphabetic)
    {
        path_str.remove(0);
    }
    Some(PathBuf::from(path_str))
}

fn percent_decode_str(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut idx = 0;
    while idx < bytes.len() {
        if bytes[idx] == b'%' && idx + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[idx + 1] as char).to_digit(16),
                (bytes[idx + 2] as char).to_digit(16),
            ) {
                out.push((h * 16 + l) as u8);
                idx += 3;
                continue;
            }
        }
        out.push(bytes[idx]);
        idx += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn normalize_launch_path(path: &Path) -> String {
    let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = canonical.to_string_lossy().into_owned();
    #[cfg(windows)]
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        return stripped.to_owned();
    }
    raw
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
pub async fn render_markdown(
    markdown: String,
    raw_html_policy: Option<String>,
    file_path: Option<String>,
) -> Result<RenderResult, AppError> {
    tokio::task::spawn_blocking(move || {
        let policy = match raw_html_policy
            .as_deref()
            .unwrap_or("allow")
            .to_ascii_lowercase()
            .as_str()
        {
            "warn" => render::RawHtmlPolicy::Warn,
            "reject" => render::RawHtmlPolicy::Reject,
            _ => render::RawHtmlPolicy::Allow,
        };
        let options = render::RenderOptions {
            raw_html_policy: policy,
            source_path: file_path,
            ..render::RenderOptions::default()
        };
        render::render_markdown_with_options(&markdown, &options)
    })
    .await
    .map_err(|err| AppError::TaskJoin(err.to_string()))?
    .map_err(AppError::from)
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

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateCatalog {
    pub templates: Vec<DocumentTemplateInfo>,
    pub existing_ids: Vec<String>,
}

/// Lists available document templates defined by the project schema and existing IDs.
#[tauri::command]
pub async fn get_document_templates(
    project_root: Option<String>,
) -> Result<TemplateCatalog, AppError> {
    tokio::task::spawn_blocking(move || {
        let root_path = project_root.as_deref().map(Path::new);
        let templates = list_document_templates(root_path);
        let mut existing_ids: Vec<String> = root_path
            .map(collect_existing_document_ids)
            .unwrap_or_default()
            .into_iter()
            .collect();
        existing_ids.sort();
        Ok(TemplateCatalog {
            templates,
            existing_ids,
        })
    })
    .await
    .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

/// Scaffolds and validates a new document from a project template.
/// If `project_root` is supplied, also writes the file to disk (failing if ID or path exists).
#[tauri::command]
pub async fn create_document_from_template(
    project_root: Option<String>,
    relative_path: Option<String>,
    req: ScaffoldDocumentRequest,
    watcher: State<'_, WatcherState>,
) -> Result<ScaffoldedDocument, AppError> {
    let root_clone = project_root.clone();
    let scaffolded = tokio::task::spawn_blocking(move || {
        scaffold_document(&req, root_clone.as_deref().map(Path::new))
            .map_err(|err| AppError::InvalidPath(err.to_string()))
    })
    .await
    .map_err(|err| AppError::TaskJoin(err.to_string()))??;

    if let Some(root) = project_root {
        let rel = relative_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&scaffolded.suggested_relative_path);
        let target_path = Path::new(&root).join(rel);
        watcher.mark_self_write(&target_path);
        create_new_file(&target_path.to_string_lossy(), &scaffolded.content).await?;
    }

    Ok(scaffolded)
}

/// Validates all Markdown files in a project folder across files (IDs, schemas, images, links, quizzes).
#[tauri::command]
pub async fn validate_project(
    root_path: String,
    raw_html_policy: Option<String>,
    lint_rules: Option<LintRuleConfig>,
) -> Result<WorkspaceValidationReport, AppError> {
    tokio::task::spawn_blocking(move || {
        let policy = match raw_html_policy
            .as_deref()
            .unwrap_or("allow")
            .to_ascii_lowercase()
            .as_str()
        {
            "warn" => render::RawHtmlPolicy::Warn,
            "reject" => render::RawHtmlPolicy::Reject,
            _ => render::RawHtmlPolicy::Allow,
        };
        let opts = WorkspaceValidationOptions {
            raw_html_policy: policy,
            lint_rules: lint_rules.unwrap_or_default(),
            ..WorkspaceValidationOptions::default()
        };
        validate_workspace(Path::new(&root_path), &opts).map_err(AppError::from)
    })
    .await
    .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

/// Runs live image checks and authoring lint rules on the active document for the editor preview.
#[tauri::command]
pub async fn check_document_diagnostics(
    markdown: String,
    file_path: Option<String>,
    project_root: Option<String>,
    lint_rules: Option<LintRuleConfig>,
) -> Result<Vec<WorkspaceIssue>, AppError> {
    tokio::task::spawn_blocking(move || {
        let file_label = file_path.as_deref().unwrap_or("untitled.md");
        let rules = lint_rules.unwrap_or_default();
        let mut issues = check_document_images(
            &markdown,
            file_path.as_deref().map(Path::new),
            project_root.as_deref().map(Path::new),
            DEFAULT_MAX_IMAGE_BYTES,
        );
        issues.extend(lint_document(&markdown, file_label, &rules));
        issues
    })
    .await
    .map_err(|err| AppError::TaskJoin(err.to_string()))
}

/// Loads project-supplied preview and print stylesheets (via overrides or `mdlab.json`).
#[tauri::command]
pub async fn load_project_stylesheets(
    project_root: Option<String>,
    preview_path: Option<String>,
    print_path: Option<String>,
) -> Result<LoadedStylesheets, AppError> {
    tokio::task::spawn_blocking(move || {
        load_stylesheets(
            project_root.as_deref(),
            preview_path.as_deref(),
            print_path.as_deref(),
        )
    })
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

/// Opens a folder (such as the active workspace root) in the OS file manager.
#[tauri::command]
pub fn open_folder_in_file_manager(path: String) -> Result<(), AppError> {
    let folder = PathBuf::from(&path);
    if !folder.is_dir() {
        return Err(AppError::InvalidPath(format!(
            "Folder not found: {path}"
        )));
    }
    open_in_file_manager(&folder)
}

/// Opens the OS Default Apps settings page so the user can set MarkdownLab as default for `.md` files.
#[tauri::command]
pub fn open_default_apps_settings() -> Result<(), AppError> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg("ms-settings:defaultapps")
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Watch(format!("Could not open Default Apps settings: {err}")))
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("/System/Library/PreferencePanes/Extensions.prefPane")
            .spawn()
            .map(|_| ())
            .map_err(|err| AppError::Watch(format!("Could not open system settings: {err}")))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Err(AppError::InvalidPath(
            "Use your desktop environment's File Manager properties or Default Applications settings to set the default Markdown handler."
                .to_owned(),
        ))
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_and_dedups_existing_launch_files() {
        let dir = std::env::temp_dir().join(format!(
            "mdlab_launch_test_{}_{}",
            std::process::id(),
            now_millis()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let note = dir.join("my note.md");
        std::fs::write(&note, "# Hello\n").expect("write note");

        let url_path = format!(
            "file://{}/my%20note.md",
            dir.to_string_lossy()
                .replace('\\', "/")
                .trim_start_matches('/')
        );
        let url_with_leading = if cfg!(windows) {
            format!(
                "file:///{}/my%20note.md",
                dir.to_string_lossy().replace('\\', "/")
            )
        } else {
            url_path
        };

        let args = vec![
            "markdownlab.exe".to_owned(),
            "--verbose".to_owned(),
            "my note.md".to_owned(),
            url_with_leading,
            "does-not-exist.md".to_owned(),
            dir.to_string_lossy().into_owned(),
        ];

        let extracted = extract_launch_files(&args, Some(&dir));
        assert_eq!(extracted.len(), 1);
        assert!(extracted[0].ends_with("my note.md"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
