use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tokio::fs;

use crate::error::AppError;
use crate::fs::write_file_atomic;

const MAX_RECENT_PROJECTS: usize = 15;

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RecentFileEntry {
    pub path: String,
    pub last_opened_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectSession {
    pub open_tabs: Vec<String>,
    pub active_tab: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectMathConfig {
    pub macros: String,
    pub preamble: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectStyleConfig {
    pub preview_stylesheet: String,
    pub print_stylesheet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ThemeColorOverrides {
    pub heading1: Option<String>,
    pub heading2: Option<String>,
    pub heading3: Option<String>,
    pub heading4: Option<String>,
    pub heading5: Option<String>,
    pub heading6: Option<String>,
    pub code_block_bg: Option<String>,
    pub callout_note: Option<String>,
    pub callout_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub recent_projects: Vec<String>,
    #[serde(default)]
    pub recent_project_timestamps: HashMap<String, u64>,
    #[serde(default)]
    pub recent_files: Vec<RecentFileEntry>,
    pub project_sessions: HashMap<String, ProjectSession>,
    pub project_math_configs: HashMap<String, ProjectMathConfig>,
    pub project_style_configs: HashMap<String, ProjectStyleConfig>,
    pub last_project: Option<String>,
    pub loose_tabs: Vec<String>,
    pub loose_active_tab: Option<String>,
    pub view_mode: String,
    pub split_orientation: String,
    pub layout_preset: String,
    pub theme: String,
    pub font_family: String,
    pub editor_font_size: u32,
    pub preview_font_size: u32,
    pub line_height: f32,
    pub content_width: u32,
    pub theme_overrides: HashMap<String, ThemeColorOverrides>,
    pub autosave: bool,
    pub load_remote_images: bool,
    pub sidebar_visible: bool,
    pub sidebar_width: u32,
    pub toc_visible: bool,
    pub toc_width: u32,
    pub math_engine: String,
    pub builtin_math_engine: String,
    pub raw_html_policy: String,
    #[serde(default)]
    pub lint_rules: mdlab_content::LintRuleConfig,
    #[serde(default)]
    pub ribbon_collapsed: bool,
    #[serde(default = "default_true")]
    pub show_start_screen: bool,
    pub global_preview_stylesheet: String,
    pub global_print_stylesheet: String,
    pub global_macros: String,
    pub global_preamble: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            recent_projects: Vec::new(),
            recent_project_timestamps: HashMap::new(),
            recent_files: Vec::new(),
            project_sessions: HashMap::new(),
            project_math_configs: HashMap::new(),
            project_style_configs: HashMap::new(),
            last_project: None,
            loose_tabs: Vec::new(),
            loose_active_tab: None,
            view_mode: "split".to_owned(),
            split_orientation: "vertical".to_owned(),
            layout_preset: "developer".to_owned(),
            theme: "system".to_owned(),
            font_family: "sans".to_owned(),
            editor_font_size: 14,
            preview_font_size: 16,
            line_height: 1.7,
            content_width: 780,
            theme_overrides: HashMap::new(),
            autosave: false,
            load_remote_images: true,
            sidebar_visible: true,
            sidebar_width: 260,
            toc_visible: true,
            toc_width: 240,
            math_engine: "builtin".to_owned(),
            builtin_math_engine: "katex".to_owned(),
            raw_html_policy: "allow".to_owned(),
            lint_rules: mdlab_content::LintRuleConfig::default(),
            ribbon_collapsed: false,
            show_start_screen: true,
            global_preview_stylesheet: String::new(),
            global_print_stylesheet: String::new(),
            global_macros: String::new(),
            global_preamble: String::new(),
        }
    }
}

impl AppSettings {
    /// Records a project path at the front of `recent_projects` without duplicates.
    pub fn touch_recent_project(&mut self, project_path: &str) {
        self.recent_projects.retain(|p| p != project_path);
        self.recent_projects.insert(0, project_path.to_owned());
        self.recent_projects.truncate(MAX_RECENT_PROJECTS);
        self.last_project = Some(project_path.to_owned());
    }
}

/// Returns the human-readable settings file path inside the OS config directory.
pub fn settings_file_path() -> Result<PathBuf, AppError> {
    let base = dirs::config_dir()
        .ok_or_else(|| AppError::InvalidPath("Could not locate OS config directory".to_owned()))?;
    Ok(base.join("MarkdownLab").join("settings.json"))
}

/// Loads application settings from disk, falling back to defaults if not created yet.
pub async fn load_settings() -> Result<AppSettings, AppError> {
    let path = settings_file_path()?;
    if !fs::try_exists(&path).await? {
        return Ok(AppSettings::default());
    }
    let raw = fs::read_to_string(&path).await?;
    if raw.trim().is_empty() {
        return Ok(AppSettings::default());
    }
    let parsed: AppSettings = serde_json::from_str(&raw)?;
    Ok(parsed)
}

/// Saves application settings to disk as pretty JSON using atomic write.
pub async fn save_settings(settings: &AppSettings) -> Result<(), AppError> {
    let path = settings_file_path()?;
    let json = serde_json::to_string_pretty(settings)?;
    let path_str = path.to_string_lossy().into_owned();
    write_file_atomic(&path_str, &json).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_roundtrip_and_recent_dedup() {
        let mut settings = AppSettings::default();
        assert!(!settings.autosave);
        assert_eq!(settings.view_mode, "split");
        assert_eq!(settings.theme, "system");
        assert_eq!(settings.layout_preset, "developer");
        assert_eq!(settings.raw_html_policy, "allow");

        settings.touch_recent_project("/proj/a");
        settings.touch_recent_project("/proj/b");
        settings.touch_recent_project("/proj/a");

        assert_eq!(settings.recent_projects, vec!["/proj/a", "/proj/b"]);
        assert_eq!(settings.last_project.as_deref(), Some("/proj/a"));

        let json = serde_json::to_string_pretty(&settings).expect("serialize");
        let parsed: AppSettings = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(parsed.recent_projects, settings.recent_projects);
        assert_eq!(parsed.content_width, 780);
    }
}
