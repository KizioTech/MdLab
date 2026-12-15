pub mod commands;
pub mod error;
pub mod export;
pub mod fs;
pub use mdlab_render as render;
pub mod tex;

use std::path::Path;

use tauri::{Emitter, Manager};

use crate::commands::{extract_launch_files, LaunchFilesState, TexDetectionState};
use crate::fs::watcher::WatcherState;
use crate::tex::render::TexCacheState;

/// Boots and runs the Tauri application.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_cwd = std::env::current_dir().ok();
    let initial_args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    let initial_files = extract_launch_files(&initial_args, initial_cwd.as_deref());
    let launch_state = LaunchFilesState::default();
    launch_state.push_all(&initial_files);

    let builder = tauri::Builder::default()
        .manage(WatcherState::default())
        .manage(TexDetectionState::default())
        .manage(TexCacheState::default())
        .manage(launch_state)
        .plugin(tauri_plugin_dialog::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        let files = extract_launch_files(&argv, Some(Path::new(&cwd)));
        if !files.is_empty() {
            if let Some(state) = app.try_state::<LaunchFilesState>() {
                state.push_all(&files);
            }
            let _ = app.emit("app:open-files", &files);
        }
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    let app = builder
        .invoke_handler(tauri::generate_handler![
            commands::render_markdown,
            commands::read_markdown_file,
            commands::write_markdown_file,
            commands::create_markdown_file,
            commands::get_sample_markdown,
            commands::get_app_info,
            commands::take_launch_files,
            commands::open_default_apps_settings,
            commands::scan_project,
            commands::validate_project,
            commands::check_document_diagnostics,
            commands::get_document_templates,
            commands::create_document_from_template,
            commands::load_project_stylesheets,
            commands::get_project_dashboard,
            commands::update_watches,
            commands::get_settings,
            commands::save_settings,
            commands::get_settings_path,
            commands::allow_asset_directory,
            commands::open_settings_folder,
            commands::open_folder_in_file_manager,
            commands::copy_asset_to_project,
            commands::save_pasted_image,
            commands::detect_tex,
            commands::render_tex_expressions,
            commands::clear_tex_cache,
            commands::force_close_window,
            commands::get_pandoc_info,
            commands::export_single,
            commands::export_batch,
            commands::merge_markdown_docs,
            commands::split_markdown_doc,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|err| {
            eprintln!("error while building MarkdownLab: {err}");
            std::process::exit(1);
        });

    app.run(|_app_handle, _event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = _event {
            let paths: Vec<String> = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .filter(|path| path.is_file())
                .map(|path| path.to_string_lossy().into_owned())
                .collect();
            if !paths.is_empty() {
                if let Some(state) = _app_handle.try_state::<LaunchFilesState>() {
                    state.push_all(&paths);
                }
                let _ = _app_handle.emit("app:open-files", &paths);
                if let Some(window) = _app_handle.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        }
    });
}
