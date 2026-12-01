struct CalloutKind {
    tag: &'static str,
    class_suffix: &'static str,
    title: &'static str,
}

const CALLOUT_KINDS: &[CalloutKind] = &[
    CalloutKind {
        tag: "[!NOTE]",
        class_suffix: "note",
        title: "Note",
    },
    CalloutKind {
        tag: "[!TIP]",
        class_suffix: "tip",
        title: "Tip",
    },
    CalloutKind {
        tag: "[!IMPORTANT]",
        class_suffix: "important",
        title: "Important",
    },
    CalloutKind {
        tag: "[!WARNING]",
        class_suffix: "warning",
        title: "Warning",
    },
    CalloutKind {
        tag: "[!CAUTION]",
        class_suffix: "caution",
        title: "Caution",
    },
    CalloutKind {
        tag: "[!INFO]",
        class_suffix: "info",
        title: "Info",
    },
];

/// Converts GitHub-style admonition blockquotes (`> [!NOTE]`, `> [!WARNING]`, etc.)
/// into semantic `.callout` containers while preserving `data-sourcepos` attributes.
pub fn transform_callouts(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0;

    while let Some(rel_start) = html[cursor..].find("<blockquote") {
        let bq_start = cursor + rel_start;
        out.push_str(&html[cursor..bq_start]);

        let Some(bq_open_end_rel) = html[bq_start..].find('>') else {
            out.push_str(&html[bq_start..]);
            return out;
        };
        let bq_open_end = bq_start + bq_open_end_rel;
        let bq_attrs = &html[bq_start + "<blockquote".len()..bq_open_end];

        let Some(bq_close_rel) = find_matching_blockquote_close(&html[bq_open_end + 1..]) else {
            out.push_str(&html[bq_start..]);
            return out;
        };
        let inner_start = bq_open_end + 1;
        let inner_end = inner_start + bq_close_rel;
        let inner = &html[inner_start..inner_end];

        if let Some((kind, transformed_inner)) = try_convert_callout(inner) {
            out.push_str(&format!(
                "<div class=\"callout callout-{}\"{bq_attrs}>\
                 <div class=\"callout-title\"><span class=\"callout-badge\">{}</span></div>\
                 <div class=\"callout-body\">{transformed_inner}</div>\
                 </div>",
                kind.class_suffix, kind.title
            ));
        } else {
            out.push_str("<blockquote");
            out.push_str(bq_attrs);
            out.push('>');
            out.push_str(inner);
            out.push_str("</blockquote>");
        }

        cursor = inner_end + "</blockquote>".len();
    }

    out.push_str(&html[cursor..]);
    out
}

fn find_matching_blockquote_close(rest: &str) -> Option<usize> {
    let mut depth = 1usize;
    let mut pos = 0;

    while pos < rest.len() {
        let next_open = rest[pos..].find("<blockquote").map(|i| pos + i);
        let next_close = rest[pos..].find("</blockquote>").map(|i| pos + i);

        match (next_open, next_close) {
            (Some(o), Some(c)) if o < c => {
                depth += 1;
                pos = o + "<blockquote".len();
            }
            (_, Some(c)) => {
                depth -= 1;
                if depth == 0 {
                    return Some(c);
                }
                pos = c + "</blockquote>".len();
            }
            _ => return None,
        }
    }
    None
}

fn try_convert_callout(inner: &str) -> Option<(&'static CalloutKind, String)> {
    let trimmed = inner.trim_start();
    if !trimmed.starts_with("<p") {
        return None;
    }
    let p_open_end = trimmed.find('>')?;
    let p_tag_open = &trimmed[..=p_open_end];
    let after_p_open = &trimmed[p_open_end + 1..];

    let matched_kind = CALLOUT_KINDS.iter().find(|k| {
        after_p_open.len() >= k.tag.len()
            && after_p_open[..k.tag.len()].eq_ignore_ascii_case(k.tag)
            && is_tag_boundary(after_p_open.as_bytes().get(k.tag.len()).copied())
    })?;

    let mut remainder = &after_p_open[matched_kind.tag.len()..];
    // Strip optional <br />, <br>, or whitespace directly after [!KIND]
    remainder = remainder.trim_start_matches([' ', '\t', '\r', '\n']);
    if let Some(r) = remainder.strip_prefix("<br />") {
        remainder = r.trim_start_matches(['\r', '\n']);
    } else if let Some(r) = remainder.strip_prefix("<br/>") {
        remainder = r.trim_start_matches(['\r', '\n']);
    } else if let Some(r) = remainder.strip_prefix("<br>") {
        remainder = r.trim_start_matches(['\r', '\n']);
    }

    // If the first paragraph is now empty (e.g. `> [!NOTE]\n>\n> Body`), remove empty `<p>...</p>`
    if let Some(after_empty_p) = remainder.strip_prefix("</p>") {
        return Some((matched_kind, after_empty_p.trim_start().to_owned()));
    }

    Some((matched_kind, format!("{p_tag_open}{remainder}")))
}

fn is_tag_boundary(next: Option<u8>) -> bool {
    matches!(next, None | Some(b' ' | b'\t' | b'\r' | b'\n' | b'<'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_note_and_warning_callouts() {
        let html = "<blockquote data-sourcepos=\"1:1-2:10\">\n<p>[!WARNING]<br />\nWatch out!</p>\n</blockquote>";
        let out = transform_callouts(html);
        assert!(out.contains("class=\"callout callout-warning\""));
        assert!(out.contains("data-sourcepos=\"1:1-2:10\""));
        assert!(out.contains("Watch out!"));
        assert!(!out.contains("[!WARNING]"));
    }

    #[test]
    fn keeps_regular_blockquotes_unchanged() {
        let html = "<blockquote>\n<p>Just a quote.</p>\n</blockquote>";
        let out = transform_callouts(html);
        assert_eq!(out, html);
    }
}
