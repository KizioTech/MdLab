use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::fs::tree::scan_project_folder;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardCard {
    pub path: String,
    pub relative_path: String,
    pub name: String,
    pub title: String,
    pub excerpt: String,
    pub word_count: usize,
    pub modified_ms: Option<u64>,
    pub size_bytes: u64,
}

/// Builds dashboard summary cards for Markdown files in a project folder off the UI thread.
pub fn build_project_dashboard(root_path: &str) -> Result<Vec<DashboardCard>, AppError> {
    let tree = scan_project_folder(root_path)?;
    let mut cards = Vec::with_capacity(tree.files.len());

    for entry in tree.files {
        let (title, excerpt, word_count) =
            summarize_markdown_file(Path::new(&entry.path), &entry.name);
        cards.push(DashboardCard {
            path: entry.path,
            relative_path: entry.relative_path,
            name: entry.name,
            title,
            excerpt,
            word_count,
            modified_ms: entry.modified_ms,
            size_bytes: entry.size_bytes,
        });
    }

    cards.sort_by(|a, b| {
        b.modified_ms
            .cmp(&a.modified_ms)
            .then_with(|| a.relative_path.cmp(&b.relative_path))
    });
    Ok(cards)
}

fn summarize_markdown_file(path: &Path, fallback_name: &str) -> (String, String, usize) {
    use std::io::{BufRead, BufReader};

    let Ok(file) = std::fs::File::open(path) else {
        return (fallback_name.to_owned(), String::new(), 0);
    };
    let reader = BufReader::new(file);

    let mut word_count = 0usize;
    let mut title: Option<String> = None;
    let mut excerpt_lines = Vec::new();
    let mut in_front_matter = false;
    let mut checked_first = false;

    for line_res in reader.lines() {
        let Ok(raw_line) = line_res else {
            break;
        };
        word_count += raw_line.split_whitespace().count();

        if title.is_some() && excerpt_lines.len() >= 2 {
            continue;
        }

        let trimmed = raw_line.trim();
        if !checked_first {
            checked_first = true;
            if trimmed == "---" {
                in_front_matter = true;
                continue;
            }
        }
        if in_front_matter {
            if trimmed == "---" || trimmed == "..." {
                in_front_matter = false;
                continue;
            }
            if title.is_none() {
                if let Some(rest) = trimmed.strip_prefix("title:") {
                    let val = rest.trim().trim_matches('"').trim_matches('\'');
                    if !val.is_empty() {
                        title = Some(val.to_owned());
                    }
                }
            }
            continue;
        }

        if title.is_none() {
            if let Some(h1) = trimmed.strip_prefix("# ") {
                let val = h1.trim();
                if !val.is_empty() {
                    title = Some(val.to_owned());
                    continue;
                }
            }
        }

        if excerpt_lines.len() < 2
            && !trimmed.is_empty()
            && !trimmed.starts_with('#')
            && !trimmed.starts_with("```")
        {
            excerpt_lines.push(trimmed.to_owned());
        }
    }

    let mut excerpt = excerpt_lines.join(" ");
    if excerpt.chars().count() > 150 {
        excerpt = excerpt.chars().take(147).collect::<String>() + "…";
    }

    (
        title.unwrap_or_else(|| fallback_name.to_owned()),
        excerpt,
        word_count,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn summarizes_frontmatter_title_and_word_count() {
        let dir = std::env::temp_dir().join("markdownlab_test_dashboard");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create dir");
        fs::write(
            dir.join("note.md"),
            "---\ntitle: Architecture Notes\n---\n\n# Ignored H1\n\nFirst paragraph with five words.\n",
        )
        .expect("write note");

        let cards = build_project_dashboard(&dir.to_string_lossy()).expect("dashboard");
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].title, "Architecture Notes");
        assert!(cards[0].excerpt.contains("First paragraph"));
        assert!(cards[0].word_count >= 10);

        let _ = fs::remove_dir_all(&dir);
    }
}
