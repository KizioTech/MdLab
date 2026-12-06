pub mod commands;
pub mod error;
pub mod export;
pub mod fs;
pub mod render;
pub mod tex;

use crate::commands::TexDetectionState;
use crate::fs::watcher::WatcherState;
use crate::tex::render::TexCacheState;

/// Boots and runs the Tauri application.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(WatcherState::default())
        .manage(TexDetectionState::default())
        .manage(TexCacheState::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::render_markdown,
            commands::read_markdown_file,
            commands::write_markdown_file,
            commands::create_markdown_file,
            commands::get_sample_markdown,
            commands::get_app_info,
            commands::scan_project,
            commands::get_project_dashboard,
            commands::update_watches,
            commands::get_settings,
            commands::save_settings,
            commands::get_settings_path,
            commands::allow_asset_directory,
            commands::open_settings_folder,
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
        .run(tauri::generate_context!())
        .unwrap_or_else(|err| {
            eprintln!("error while running MarkdownLab: {err}");
            std::process::exit(1);
        });
}
