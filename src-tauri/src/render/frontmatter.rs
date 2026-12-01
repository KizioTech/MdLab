use serde::Serialize;

use crate::render::math::escape_html;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FrontMatterEntry {
    pub key: String,
    pub values: Vec<String>,
    pub is_list: bool,
}

/// Parses simple YAML front matter (scalars, quoted strings, inline `[a, b]` lists, and `- item` lists).
pub fn parse_yaml_front_matter(raw: &str) -> Vec<FrontMatterEntry> {
    let mut entries = Vec::new();
    let lines: Vec<&str> = raw.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        i += 1;

        if trimmed.is_empty() || trimmed == "---" || trimmed == "..." || trimmed.starts_with('#') {
            continue;
        }

        let Some((raw_key, raw_val)) = trimmed.split_once(':') else {
            continue;
        };
        let key = raw_key.trim().to_owned();
        if key.is_empty() {
            continue;
        }

        let val = raw_val.trim();
        if val.is_empty() {
            // Collect subsequent `- item` YAML list lines
            let mut items = Vec::new();
            while i < lines.len() {
                let next_trimmed = lines[i].trim();
                if let Some(rest) = next_trimmed.strip_prefix("- ") {
                    items.push(unquote(rest.trim()));
                    i += 1;
                } else if next_trimmed.is_empty() {
                    i += 1;
                } else {
                    break;
                }
            }
            if !items.is_empty() {
                entries.push(FrontMatterEntry {
                    key,
                    values: items,
                    is_list: true,
                });
            }
        } else if val.starts_with('[') && val.ends_with(']') {
            let inner = &val[1..val.len() - 1];
            let items: Vec<String> = inner
                .split(',')
                .map(|s| unquote(s.trim()))
                .filter(|s| !s.is_empty())
                .collect();
            entries.push(FrontMatterEntry {
                key,
                values: items,
                is_list: true,
            });
        } else {
            entries.push(FrontMatterEntry {
                key,
                values: vec![unquote(val)],
                is_list: false,
            });
        }
    }

    entries
}

/// Renders parsed front matter entries as a styled metadata card HTML block.
pub fn render_front_matter_card(entries: &[FrontMatterEntry]) -> String {
    if entries.is_empty() {
        return String::new();
    }

    let mut html = String::from(
        "<aside class=\"mdlab-frontmatter\" aria-label=\"Document metadata\">\
         <div class=\"fm-header\">Document Metadata</div>\
         <dl class=\"fm-grid\">",
    );

    for entry in entries {
        html.push_str("<dt class=\"fm-key\">");
        html.push_str(&escape_html(&entry.key));
        html.push_str("</dt><dd class=\"fm-val\">");
        if entry.is_list {
            html.push_str("<span class=\"fm-tags\">");
            for item in &entry.values {
                html.push_str("<span class=\"fm-tag\">");
                html.push_str(&escape_html(item));
                html.push_str("</span>");
            }
            html.push_str("</span>");
        } else {
            let text = entry.values.first().map(String::as_str).unwrap_or("");
            html.push_str(&escape_html(text));
        }
        html.push_str("</dd>");
    }

    html.push_str("</dl></aside>\n");
    html
}

fn unquote(s: &str) -> String {
    if s.len() >= 2
        && ((s.starts_with('"') && s.ends_with('"')) || (s.starts_with('\'') && s.ends_with('\'')))
    {
        s[1..s.len() - 1].to_owned()
    } else {
        s.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_scalars_inline_lists_and_block_lists() {
        let yaml = "---\ntitle: \"MarkdownLab\"\ndate: 2026-12-01\ntags: [rust, tauri, md]\nauthors:\n  - Alice\n  - Bob\n---\n";
        let entries = parse_yaml_front_matter(yaml);
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].key, "title");
        assert_eq!(entries[0].values, vec!["MarkdownLab"]);
        assert_eq!(entries[2].values, vec!["rust", "tauri", "md"]);
        assert!(entries[2].is_list);
        assert_eq!(entries[3].values, vec!["Alice", "Bob"]);
        assert!(entries[3].is_list);
    }
}
