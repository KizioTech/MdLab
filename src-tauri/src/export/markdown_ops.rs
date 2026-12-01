use std::path::Path;

use comrak::Anchorizer;
use serde::Serialize;

use crate::error::AppError;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitSection {
    pub index: usize,
    pub title: String,
    pub file_name: String,
    pub content: String,
}

/// Removes leading YAML front matter (`--- ... ---` or `--- ... ...`) from a Markdown document.
pub fn strip_yaml_front_matter(source: &str) -> String {
    let normalized = source.strip_prefix('\u{feff}').unwrap_or(source);
    let mut lines = normalized.split_inclusive('\n');
    let Some(first) = lines.next() else {
        return String::new();
    };
    if first.trim() != "---" {
        return normalized.to_owned();
    }

    let mut consumed = first.len();
    for line in lines {
        consumed += line.len();
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            let rest = &normalized[consumed..];
            return rest.trim_start_matches(['\r', '\n']).to_owned();
        }
    }

    // Unclosed front matter delimiter: return untouched.
    normalized.to_owned()
}

/// Merges multiple Markdown files in order with an optional generated Table of Contents.
pub fn merge_markdown_files(
    file_paths: &[String],
    document_title: &str,
    include_toc: bool,
) -> Result<String, AppError> {
    let mut sections: Vec<(String, String)> = Vec::with_capacity(file_paths.len());

    for path_str in file_paths {
        let raw = std::fs::read_to_string(path_str)?;
        let stripped = strip_yaml_front_matter(&raw);
        let fallback_name = Path::new(path_str)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Section")
            .to_owned();
        sections.push((fallback_name, stripped));
    }

    let mut body = String::new();
    for (idx, (fallback_name, content)) in sections.iter().enumerate() {
        if idx > 0 {
            body.push_str("\n\n---\n\n");
        }
        let trimmed = content.trim();
        if !starts_with_h1(trimmed) {
            body.push_str("# ");
            body.push_str(fallback_name);
            body.push_str("\n\n");
        }
        body.push_str(trimmed);
        body.push('\n');
    }

    let mut out = String::new();
    let title = document_title.trim();
    if !title.is_empty() {
        out.push_str("# ");
        out.push_str(title);
        out.push_str("\n\n");
    }

    if include_toc {
        let toc_md = generate_markdown_toc(&body);
        if !toc_md.is_empty() {
            out.push_str("## Table of Contents\n\n");
            out.push_str(&toc_md);
            out.push_str("\n---\n\n");
        }
    }

    out.push_str(&body);
    Ok(out)
}

/// Splits a Markdown document into sections at each H1 or H2 heading outside fenced code blocks.
pub fn split_markdown_by_heading(source: &str, split_level: u8) -> Vec<SplitSection> {
    let level = if split_level == 2 { 2 } else { 1 };
    let marker = if level == 2 { "## " } else { "# " };
    let stripped = strip_yaml_front_matter(source);

    let mut raw_sections: Vec<(String, String)> = Vec::new();
    let mut current_title = String::from("Introduction");
    let mut current_buf = String::new();
    let mut in_fence = false;
    let mut fence_char = '`';
    let mut fence_len = 0usize;

    for line in stripped.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if let Some((ch, count)) = detect_fence_prefix(trimmed) {
            if !in_fence {
                in_fence = true;
                fence_char = ch;
                fence_len = count;
            } else if ch == fence_char && count >= fence_len {
                in_fence = false;
            }
            current_buf.push_str(line);
            continue;
        }

        if !in_fence && line.starts_with(marker) {
            if !current_buf.trim().is_empty() {
                raw_sections.push((current_title.clone(), current_buf.trim().to_owned()));
                current_buf.clear();
            }
            current_title = line[marker.len()..].trim().to_owned();
        }
        current_buf.push_str(line);
    }

    if !current_buf.trim().is_empty() {
        raw_sections.push((current_title, current_buf.trim().to_owned()));
    }

    if raw_sections.is_empty() {
        raw_sections.push(("Document".to_owned(), stripped.trim().to_owned()));
    }

    raw_sections
        .into_iter()
        .enumerate()
        .map(|(idx, (title, mut content))| {
            content.push('\n');
            let slug = slugify_filename(&title);
            let file_name = format!("{:02}-{slug}.md", idx + 1);
            SplitSection {
                index: idx + 1,
                title,
                file_name,
                content,
            }
        })
        .collect()
}

fn starts_with_h1(text: &str) -> bool {
    text.lines()
        .find(|l| !l.trim().is_empty())
        .is_some_and(|l| l.starts_with("# "))
}

fn generate_markdown_toc(markdown: &str) -> String {
    let mut toc = String::new();
    let mut anchorizer = Anchorizer::new();
    let mut in_fence = false;
    let mut fence_char = '`';
    let mut fence_len = 0usize;

    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if let Some((ch, count)) = detect_fence_prefix(trimmed) {
            if !in_fence {
                in_fence = true;
                fence_char = ch;
                fence_len = count;
            } else if ch == fence_char && count >= fence_len {
                in_fence = false;
            }
            continue;
        }
        if in_fence {
            continue;
        }

        let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
        if (1..=4).contains(&hashes) && trimmed.as_bytes().get(hashes) == Some(&b' ') {
            let text = trimmed[hashes + 1..].trim();
            if !text.is_empty() {
                let slug = anchorizer.anchorize(text.to_owned());
                let indent = "  ".repeat(hashes - 1);
                toc.push_str(&format!("{indent}- [{text}](#{slug})\n"));
            }
        }
    }

    toc
}

fn detect_fence_prefix(trimmed: &str) -> Option<(char, usize)> {
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count >= 3 {
        Some((first, count))
    } else {
        None
    }
}

fn slugify_filename(title: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in title.chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let trimmed = slug.trim_matches('-');
    if trimmed.is_empty() {
        "section".to_owned()
    } else {
        trimmed.chars().take(48).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_yaml_front_matter_cleanly() {
        let md = "---\ntitle: Test\ntags: [a, b]\n---\n\n# Heading\nBody\n";
        let stripped = strip_yaml_front_matter(md);
        assert_eq!(stripped, "# Heading\nBody\n");
    }

    #[test]
    fn splits_by_h1_and_ignores_code_fences() {
        let md = "# First\nIntro\n\n```bash\n# comment inside code\n```\n\n# Second\nMore\n";
        let parts = split_markdown_by_heading(md, 1);
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0].file_name, "01-first.md");
        assert!(parts[0].content.contains("# comment inside code"));
        assert_eq!(parts[1].file_name, "02-second.md");
    }

    #[test]
    fn merges_files_with_generated_toc() {
        let dir = std::env::temp_dir().join("markdownlab_test_merge");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("mkdir");
        let p1 = dir.join("a.md");
        let p2 = dir.join("b.md");
        std::fs::write(&p1, "---\ntitle: A\n---\n\n# Alpha\nText A\n").expect("write a");
        std::fs::write(&p2, "# Beta\nText B\n").expect("write b");

        let merged = merge_markdown_files(
            &[
                p1.to_string_lossy().into_owned(),
                p2.to_string_lossy().into_owned(),
            ],
            "Combined Book",
            true,
        )
        .expect("merge");

        assert!(merged.contains("# Combined Book"));
        assert!(merged.contains("## Table of Contents"));
        assert!(merged.contains("- [Alpha](#alpha)"));
        assert!(merged.contains("- [Beta](#beta)"));
        assert!(!merged.contains("title: A"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
