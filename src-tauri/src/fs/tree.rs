use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use walkdir::WalkDir;

use crate::error::AppError;

const SKIPPED_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "venv",
    "__pycache__",
];

/// Returns true if the path has a Markdown extension (`.md`, `.markdown`, or `.mdx`).
pub fn is_markdown_file(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown" | "mdx")
}

/// Returns true if a directory name should be skipped during project tree scans.
pub fn should_skip_dir_name(name: &str) -> bool {
    SKIPPED_DIRS
        .iter()
        .any(|&skip| skip.eq_ignore_ascii_case(name))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub children: Vec<TreeNode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileEntry {
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub modified_ms: Option<u64>,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTree {
    pub root_path: String,
    pub root_name: String,
    pub tree: Vec<TreeNode>,
    pub files: Vec<ProjectFileEntry>,
    pub all_files: Vec<ProjectFileEntry>,
}

#[derive(Default)]
struct DirBuilder {
    dirs: BTreeMap<String, DirBuilder>,
    files: Vec<ProjectFileEntry>,
}

impl DirBuilder {
    fn insert(&mut self, components: &[String], entry: ProjectFileEntry) {
        if let Some((head, tail)) = components.split_first() {
            if tail.is_empty() {
                self.files.push(entry);
            } else {
                self.dirs
                    .entry(head.clone())
                    .or_default()
                    .insert(tail, entry);
            }
        }
    }

    fn into_nodes(mut self, root: &Path, rel_prefix: &str) -> Vec<TreeNode> {
        let mut nodes = Vec::with_capacity(self.dirs.len() + self.files.len());

        for (dir_name, child_builder) in self.dirs {
            let rel_path = if rel_prefix.is_empty() {
                dir_name.clone()
            } else {
                format!("{rel_prefix}/{dir_name}")
            };
            let full_path = root.join(&rel_path);
            let children = child_builder.into_nodes(root, &rel_path);
            if !children.is_empty() {
                nodes.push(TreeNode {
                    name: dir_name,
                    path: full_path.to_string_lossy().into_owned(),
                    relative_path: rel_path,
                    is_dir: true,
                    children,
                });
            }
        }

        self.files
            .sort_by(|a, b| compare_case_insensitive(&a.name, &b.name));
        for file in self.files {
            nodes.push(TreeNode {
                name: file.name,
                path: file.path,
                relative_path: file.relative_path,
                is_dir: false,
                children: Vec::new(),
            });
        }

        nodes
    }
}

fn compare_case_insensitive(a: &str, b: &str) -> Ordering {
    a.to_ascii_lowercase()
        .cmp(&b.to_ascii_lowercase())
        .then_with(|| a.cmp(b))
}

fn normalize_rel_path(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// Scans a project folder off-thread and returns a pruned directory tree plus a flat file index.
pub fn scan_project_folder(root_str: &str) -> Result<ProjectTree, AppError> {
    let root = Path::new(root_str);
    if !root.is_dir() {
        return Err(AppError::InvalidPath(format!(
            "Not a directory: {root_str}"
        )));
    }

    let root_name = root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(root_str)
        .to_owned();

    let mut builder = DirBuilder::default();
    let mut files = Vec::new();
    let mut all_files = Vec::new();

    let walker = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                return !should_skip_dir_name(&name);
            }
            true
        });

    for entry_res in walker {
        let Ok(entry) = entry_res else {
            continue;
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();

        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        let components: Vec<String> = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect();
        if components.is_empty() {
            continue;
        }

        let rel_str = normalize_rel_path(rel);
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled.md")
            .to_owned();

        let (modified_ms, size_bytes) = match entry.metadata() {
            Ok(meta) => {
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64);
                (modified, meta.len())
            }
            Err(_) => (None, 0),
        };

        let file_entry = ProjectFileEntry {
            name,
            path: path.to_string_lossy().into_owned(),
            relative_path: rel_str,
            modified_ms,
            size_bytes,
        };

        all_files.push(file_entry.clone());
        if is_markdown_file(path) {
            files.push(file_entry.clone());
            builder.insert(&components, file_entry);
        }
    }

    files.sort_by(|a, b| compare_case_insensitive(&a.relative_path, &b.relative_path));
    all_files.sort_by(|a, b| compare_case_insensitive(&a.relative_path, &b.relative_path));
    let tree = builder.into_nodes(root, "");

    Ok(ProjectTree {
        root_path: root.to_string_lossy().into_owned(),
        root_name,
        tree,
        files,
        all_files,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn scans_markdown_files_and_skips_noise() {
        let root = std::env::temp_dir().join("markdownlab_test_scan");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("docs/sub")).expect("create docs");
        fs::create_dir_all(root.join("empty_dir")).expect("create empty_dir");
        fs::create_dir_all(root.join("node_modules/pkg")).expect("create node_modules");

        fs::write(root.join("README.md"), "# Root").expect("write readme");
        fs::write(root.join("docs/guide.markdown"), "# Guide").expect("write guide");
        fs::write(root.join("docs/sub/post.mdx"), "# MDX").expect("write mdx");
        fs::write(root.join("docs/image.png"), "not md").expect("write png");
        fs::write(root.join("node_modules/pkg/ignored.md"), "# Ignored").expect("write ignored");

        let result = scan_project_folder(&root.to_string_lossy()).expect("scan succeeds");
        assert_eq!(result.files.len(), 3);
        assert!(result.files.iter().any(|f| f.relative_path == "README.md"));
        assert!(result
            .files
            .iter()
            .any(|f| f.relative_path == "docs/guide.markdown"));
        assert!(result
            .files
            .iter()
            .any(|f| f.relative_path == "docs/sub/post.mdx"));
        assert!(!result.files.iter().any(|f| f.name == "ignored.md"));
        assert_eq!(result.all_files.len(), 4);
        assert!(result
            .all_files
            .iter()
            .any(|f| f.relative_path == "docs/image.png"));
        assert!(!result.all_files.iter().any(|f| f.name == "ignored.md"));
        assert!(!result.tree.iter().any(|n| n.name == "empty_dir"));

        let _ = fs::remove_dir_all(&root);
    }
}
