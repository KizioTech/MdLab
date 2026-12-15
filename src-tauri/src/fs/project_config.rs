use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// Optional project-level configuration loaded from `mdlab.json` or `.mdlab.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectManifest {
    pub preview_css: Option<String>,
    pub print_css: Option<String>,
    pub frontmatter_schema: Option<String>,
    pub quiz_schema: Option<String>,
}

/// Resolved stylesheet contents for live preview and print preview.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedStylesheets {
    pub preview_css: Option<String>,
    pub print_css: Option<String>,
    pub resolved_preview_path: Option<String>,
    pub resolved_print_path: Option<String>,
    pub errors: Vec<String>,
}

pub fn load_project_manifest(project_root: Option<&str>) -> Option<ProjectManifest> {
    let root = project_root.map(Path::new)?;
    for name in ["mdlab.json", ".mdlab.json"] {
        let candidate = root.join(name);
        if candidate.is_file() {
            if let Ok(raw) = std::fs::read_to_string(&candidate) {
                if let Ok(parsed) = serde_json::from_str::<ProjectManifest>(&raw) {
                    return Some(parsed);
                }
            }
        }
    }
    None
}

/// Loads project-supplied preview and print stylesheets, resolving relative paths
/// against `project_root` and falling back to `mdlab.json` / `.mdlab.json`.
pub fn load_stylesheets(
    project_root: Option<&str>,
    preview_override: Option<&str>,
    print_override: Option<&str>,
) -> Result<LoadedStylesheets, AppError> {
    let manifest = load_project_manifest(project_root);

    let preview_spec = non_empty(preview_override).or_else(|| {
        manifest
            .as_ref()
            .and_then(|m| non_empty(m.preview_css.as_deref()))
    });
    let print_spec = non_empty(print_override).or_else(|| {
        manifest
            .as_ref()
            .and_then(|m| non_empty(m.print_css.as_deref()))
    });

    let mut errors = Vec::new();
    let (preview_css, resolved_preview_path) =
        read_optional_css(preview_spec, project_root, "preview", &mut errors);
    let (print_css, resolved_print_path) =
        read_optional_css(print_spec, project_root, "print", &mut errors);

    Ok(LoadedStylesheets {
        preview_css,
        print_css,
        resolved_preview_path,
        resolved_print_path,
        errors,
    })
}

fn non_empty(val: Option<&str>) -> Option<String> {
    val.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn resolve_css_path(spec: &str, project_root: Option<&str>) -> PathBuf {
    let p = PathBuf::from(spec);
    if p.is_absolute() {
        p
    } else if let Some(root) = project_root {
        Path::new(root).join(p)
    } else {
        p
    }
}

fn read_optional_css(
    spec: Option<String>,
    project_root: Option<&str>,
    kind: &str,
    errors: &mut Vec<String>,
) -> (Option<String>, Option<String>) {
    let Some(spec) = spec else {
        return (None, None);
    };
    let path = resolve_css_path(&spec, project_root);
    let path_str = path.to_string_lossy().into_owned();
    match std::fs::read_to_string(&path) {
        Ok(css) => (Some(css), Some(path_str)),
        Err(err) => {
            errors.push(format!(
                "Could not read {kind} stylesheet '{path_str}': {err}"
            ));
            (None, Some(path_str))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn loads_preview_and_print_stylesheets_from_manifest_and_overrides() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("mdlab_css_test_{}_{}", std::process::id(), nanos));
        std::fs::create_dir_all(dir.join("styles")).expect("create styles dir");
        std::fs::write(
            dir.join("styles/preview.css"),
            ".markdown-body { color: navy; }",
        )
        .expect("write preview.css");
        std::fs::write(dir.join("styles/print.css"), "body { font-size: 11pt; }")
            .expect("write print.css");
        std::fs::write(
            dir.join("styles/alt.css"),
            ".markdown-body { color: maroon; }",
        )
        .expect("write alt.css");
        std::fs::write(
            dir.join("mdlab.json"),
            r#"{"previewCss":"styles/preview.css","printCss":"styles/print.css"}"#,
        )
        .expect("write mdlab.json");

        let root_str = dir.to_string_lossy().into_owned();
        let loaded = load_stylesheets(Some(&root_str), None, None).expect("load from manifest");
        assert!(loaded.errors.is_empty());
        assert_eq!(
            loaded.preview_css.as_deref(),
            Some(".markdown-body { color: navy; }")
        );
        assert_eq!(
            loaded.print_css.as_deref(),
            Some("body { font-size: 11pt; }")
        );

        let overridden =
            load_stylesheets(Some(&root_str), Some("styles/alt.css"), None).expect("override");
        assert_eq!(
            overridden.preview_css.as_deref(),
            Some(".markdown-body { color: maroon; }")
        );
        assert_eq!(
            overridden.print_css.as_deref(),
            Some("body { font-size: 11pt; }")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
