use comrak::nodes::{AstNode, NodeValue};
use serde::{Deserialize, Serialize};

use crate::math::{is_math_placeholder, is_math_placeholder_open};

/// Policy controlling how raw HTML embedded in Markdown is handled.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RawHtmlPolicy {
    /// Pass raw HTML through (current editor default).
    #[default]
    Allow,
    /// Allow raw HTML in the output while recording warnings with line numbers.
    Warn,
    /// Fail rendering with an error reporting the file and line number.
    Reject,
}

/// Warning emitted when raw HTML is encountered under [`RawHtmlPolicy::Warn`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawHtmlWarning {
    pub file: Option<String>,
    pub line: usize,
    pub snippet: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RawHtmlHit {
    pub line: usize,
    pub snippet: String,
}

/// Collects user-authored raw HTML blocks and inline tags from the AST, ignoring
/// internal math placeholders.
pub(crate) fn find_raw_html_hits<'a>(root: &'a AstNode<'a>) -> Vec<RawHtmlHit> {
    let mut hits = Vec::new();

    for node in root.descendants() {
        let borrowed = node.data.borrow();
        let line = borrowed.sourcepos.start.line.max(1);
        match borrowed.value {
            NodeValue::HtmlBlock(ref hb) => {
                if !is_math_placeholder(&hb.literal) {
                    hits.push(RawHtmlHit {
                        line,
                        snippet: summarize_snippet(&hb.literal),
                    });
                }
            }
            NodeValue::HtmlInline(ref literal) => {
                if is_math_placeholder(literal) || is_math_placeholder_open(literal) {
                    continue;
                }
                if literal == "</span>"
                    && node.previous_sibling().is_some_and(|prev| {
                        matches!(
                            prev.data.borrow().value,
                            NodeValue::HtmlInline(ref lit) if is_math_placeholder_open(lit)
                        )
                    })
                {
                    continue;
                }
                let trimmed = literal.trim();
                // Skip bare closing tags like `</span>` so `<span ...>...</span>` only warns once.
                if trimmed.starts_with("</") {
                    continue;
                }
                hits.push(RawHtmlHit {
                    line,
                    snippet: summarize_snippet(trimmed),
                });
            }
            _ => {}
        }
    }

    hits
}

pub(crate) fn to_warnings(hits: &[RawHtmlHit], file: Option<&str>) -> Vec<RawHtmlWarning> {
    hits.iter()
        .map(|hit| {
            let location = match file {
                Some(path) => format!("{path}:{}", hit.line),
                None => format!("line {}", hit.line),
            };
            RawHtmlWarning {
                file: file.map(ToOwned::to_owned),
                line: hit.line,
                snippet: hit.snippet.clone(),
                message: format!("{location}: raw HTML is discouraged ({})", hit.snippet),
            }
        })
        .collect()
}

fn summarize_snippet(raw: &str) -> String {
    let single_line = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out = String::new();
    for (idx, ch) in single_line.chars().enumerate() {
        if idx >= 48 {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

const BLOCKED_TAGS_WITH_BODY: &[&str] = &["script", "style", "noscript"];
const BLOCKED_TAGS_SELF: &[&str] = &[
    "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "meta", "link",
    "base",
];

/// Sanitizes rendered HTML by stripping unsafe tags (`<script>`, `<style>`, `<iframe>`, etc.),
/// inline event-handler attributes (`on*`), and `javascript:` / `vbscript:` / `data:text/html` URLs.
pub fn sanitize_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0;

    while let Some(rel) = html[cursor..].find('<') {
        let tag_start = cursor + rel;
        out.push_str(&html[cursor..tag_start]);

        // Preserve HTML comments safely or strip them; stripping comments avoids hidden payloads.
        if html[tag_start..].starts_with("<!--") {
            if let Some(end_rel) = html[tag_start + 4..].find("-->") {
                cursor = tag_start + 4 + end_rel + 3;
                continue;
            }
            return out;
        }

        let Some(tag_end) = find_tag_end(html, tag_start + 1) else {
            out.push_str(&html[tag_start..]);
            return out;
        };

        let tag_inner = &html[tag_start + 1..tag_end];
        let trimmed = tag_inner.trim();
        let is_closing = trimmed.starts_with('/');
        let name_slice = trimmed.trim_start_matches('/');
        let tag_name = name_slice
            .split(|c: char| c.is_ascii_whitespace() || c == '/')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();

        if BLOCKED_TAGS_WITH_BODY.contains(&tag_name.as_str()) {
            if !is_closing {
                let close_pat = format!("</{tag_name}");
                if let Some(close_rel) = html[tag_end + 1..]
                    .to_ascii_lowercase()
                    .find(&close_pat)
                {
                    let after_close = tag_end + 1 + close_rel;
                    if let Some(close_gt) = html[after_close..].find('>') {
                        cursor = after_close + close_gt + 1;
                        continue;
                    }
                }
            }
            cursor = tag_end + 1;
            continue;
        }

        if BLOCKED_TAGS_SELF.contains(&tag_name.as_str()) {
            cursor = tag_end + 1;
            continue;
        }

        if is_closing {
            out.push('<');
            out.push_str(tag_inner);
            out.push('>');
        } else {
            out.push_str(&sanitize_open_tag(tag_inner));
        }

        cursor = tag_end + 1;
    }

    out.push_str(&html[cursor..]);
    out
}

fn find_tag_end(html: &str, mut pos: usize) -> Option<usize> {
    let bytes = html.as_bytes();
    let mut quote: Option<u8> = None;
    while pos < bytes.len() {
        let b = bytes[pos];
        match quote {
            Some(q) => {
                if b == q {
                    quote = None;
                }
            }
            None => {
                if b == b'"' || b == b'\'' {
                    quote = Some(b);
                } else if b == b'>' {
                    return Some(pos);
                }
            }
        }
        pos += 1;
    }
    None
}

fn sanitize_open_tag(tag_inner: &str) -> String {
    let trimmed = tag_inner.trim();
    let self_closing = trimmed.ends_with('/');
    let body = trimmed.trim_end_matches('/').trim_end();

    let mut split_idx = 0;
    for (idx, ch) in body.char_indices() {
        if ch.is_ascii_whitespace() {
            split_idx = idx;
            break;
        }
        split_idx = idx + ch.len_utf8();
    }
    let tag_name = &body[..split_idx];
    let attrs_raw = body[split_idx..].trim();

    if attrs_raw.is_empty() {
        return if self_closing {
            format!("<{tag_name} />")
        } else {
            format!("<{tag_name}>")
        };
    }

    let kept_attrs = parse_and_filter_attrs(attrs_raw);
    let mut out = format!("<{tag_name}");
    for (name, val) in kept_attrs {
        out.push(' ');
        out.push_str(&name);
        if let Some(v) = val {
            out.push_str("=\"");
            out.push_str(&v);
            out.push('"');
        }
    }
    if self_closing {
        out.push_str(" /");
    }
    out.push('>');
    out
}

fn parse_and_filter_attrs(input: &str) -> Vec<(String, Option<String>)> {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    let mut attrs = Vec::new();

    while i < len {
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= len {
            break;
        }
        let name_start = i;
        while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' {
            i += 1;
        }
        let name = input[name_start..i].to_owned();
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        let value = if i < len && bytes[i] == b'=' {
            i += 1;
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < len && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                i += 1;
                let v_start = i;
                while i < len && bytes[i] != q {
                    i += 1;
                }
                let v = input[v_start..i].to_owned();
                if i < len {
                    i += 1;
                }
                Some(v)
            } else {
                let v_start = i;
                while i < len && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                Some(input[v_start..i].to_owned())
            }
        } else {
            None
        };

        let lower_name = name.to_ascii_lowercase();
        if lower_name.starts_with("on") || lower_name == "srcdoc" {
            continue;
        }
        if matches!(
            lower_name.as_str(),
            "href" | "src" | "action" | "formaction" | "xlink:href"
        ) {
            if let Some(ref v) = value {
                if is_unsafe_url(v) {
                    continue;
                }
            }
        }

        attrs.push((name, value));
    }

    attrs
}

fn is_unsafe_url(raw: &str) -> bool {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect::<String>()
        .to_ascii_lowercase();
    cleaned.starts_with("javascript:")
        || cleaned.starts_with("vbscript:")
        || cleaned.starts_with("data:text/html")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_scripts_event_handlers_and_javascript_urls() {
        let dirty = "<p onclick=\"alert(1)\">Hi <a href=\"javascript:alert(2)\">bad</a> <a href=\"https://example.com\">good</a></p><script>evil()</script><iframe src=\"x\"></iframe>";
        let clean = sanitize_html(dirty);
        assert!(clean.contains("<p>Hi <a>bad</a> <a href=\"https://example.com\">good</a></p>"));
        assert!(!clean.contains("onclick"));
        assert!(!clean.contains("javascript:"));
        assert!(!clean.contains("<script"));
        assert!(!clean.contains("evil()"));
        assert!(!clean.contains("<iframe"));
    }
}
