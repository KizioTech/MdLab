use serde::Serialize;

/// A single extracted LaTeX math expression from a Markdown document.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MathSegment {
    pub id: usize,
    pub tex: String,
    pub display: bool,
    pub line: usize,
}

/// Result of extracting math expressions before Markdown parsing.
pub struct ExtractedMath {
    pub masked_markdown: String,
    pub segments: Vec<MathSegment>,
}

/// Escapes HTML special characters for safe attribute and fallback text embedding.
pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Scans Markdown for `$...$`, `$$...$$`, `\(...\)`, and `\[...\]` outside code blocks/spans,
/// replacing them with HTML placeholders that survive `comrak` untouched.
pub fn extract_math_segments(source: &str) -> ExtractedMath {
    extract_math_segments_with_offset(source, 0)
}

/// Like [`extract_math_segments`], starting placeholder IDs at `start_id`.
pub fn extract_math_segments_with_offset(source: &str, start_id: usize) -> ExtractedMath {
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut segments = Vec::new();
    let mut i = 0;

    let mut in_fence = false;
    let mut fence_char: u8 = 0;
    let mut fence_len: usize = 0;
    let mut inline_code_ticks: usize = 0;
    let mut line: usize = 1;

    while i < len {
        let at_line_start = i == 0 || bytes[i - 1] == b'\n';

        // Handle fenced code blocks (``` or ~~~) at line starts.
        if inline_code_ticks == 0 && at_line_start {
            let mut ws = i;
            let mut spaces = 0;
            while ws < len && bytes[ws] == b' ' && spaces < 3 {
                ws += 1;
                spaces += 1;
            }
            if ws < len && (bytes[ws] == b'`' || bytes[ws] == b'~') {
                let ch = bytes[ws];
                let mut count = 0;
                while ws + count < len && bytes[ws + count] == ch {
                    count += 1;
                }
                if count >= 3 {
                    if !in_fence {
                        in_fence = true;
                        fence_char = ch;
                        fence_len = count;
                    } else if ch == fence_char && count >= fence_len {
                        // Closing fence must only have trailing whitespace on its line.
                        let mut k = ws + count;
                        while k < len
                            && (bytes[k] == b' ' || bytes[k] == b'\t' || bytes[k] == b'\r')
                        {
                            k += 1;
                        }
                        if k == len || bytes[k] == b'\n' {
                            in_fence = false;
                        }
                    }
                    let line_end = find_line_end(bytes, i);
                    let slice = &source[i..line_end];
                    line += count_newlines(slice);
                    out.push_str(slice);
                    i = line_end;
                    continue;
                }
            }
        }

        if in_fence {
            let line_end = find_line_end(bytes, i);
            let slice = &source[i..line_end];
            line += count_newlines(slice);
            out.push_str(slice);
            i = line_end;
            continue;
        }

        // Handle inline code backticks (`...`).
        if bytes[i] == b'`' {
            let mut ticks = 0;
            while i + ticks < len && bytes[i + ticks] == b'`' {
                ticks += 1;
            }
            if inline_code_ticks == 0 {
                inline_code_ticks = ticks;
            } else if inline_code_ticks == ticks {
                inline_code_ticks = 0;
            }
            out.push_str(&source[i..i + ticks]);
            i += ticks;
            continue;
        }

        if inline_code_ticks > 0 {
            let ch = source[i..].chars().next().unwrap_or(' ');
            if ch == '\n' {
                line += 1;
            }
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }

        // Preserve escaped characters like \$ or \\.
        if bytes[i] == b'\\' && i + 1 < len {
            let next = bytes[i + 1];
            if next == b'$' || next == b'\\' {
                out.push_str(&source[i..i + 2]);
                i += 2;
                continue;
            }
            // \[ ... \] display math
            if next == b'[' {
                if let Some((end_idx, inner)) = find_closing_delim(source, i + 2, "\\]") {
                    let trimmed = inner.trim();
                    if !trimmed.is_empty() {
                        let id = push_segment(&mut segments, start_id, trimmed, true, line);
                        push_placeholder(&mut out, id);
                        line += count_newlines(&source[i..end_idx]);
                        i = end_idx;
                        continue;
                    }
                }
            }
            // \( ... \) inline math (single-line)
            if next == b'(' {
                if let Some((end_idx, inner)) = find_closing_inline_delim(source, i + 2, "\\)") {
                    let trimmed = inner.trim();
                    if !trimmed.is_empty() {
                        let id = push_segment(&mut segments, start_id, trimmed, false, line);
                        push_placeholder(&mut out, id);
                        line += count_newlines(&source[i..end_idx]);
                        i = end_idx;
                        continue;
                    }
                }
            }
        }

        // $$ ... $$ display math
        if bytes[i] == b'$' && i + 1 < len && bytes[i + 1] == b'$' {
            if let Some((end_idx, inner)) = find_closing_dollars_display(source, i + 2) {
                let trimmed = inner.trim();
                if !trimmed.is_empty() {
                    let id = push_segment(&mut segments, start_id, trimmed, true, line);
                    push_placeholder(&mut out, id);
                    line += count_newlines(&source[i..end_idx]);
                    i = end_idx;
                    continue;
                }
            }
        }

        // $ ... $ inline math (Pandoc-style rules to avoid false positives on currency like $5 and $10)
        if bytes[i] == b'$' {
            if let Some((end_idx, inner)) = find_closing_inline_dollar(source, i + 1) {
                let id = push_segment(&mut segments, start_id, inner, false, line);
                push_placeholder(&mut out, id);
                line += count_newlines(&source[i..end_idx]);
                i = end_idx;
                continue;
            }
        }

        let ch = source[i..].chars().next().unwrap_or(' ');
        if ch == '\n' {
            line += 1;
        }
        out.push(ch);
        i += ch.len_utf8();
    }

    ExtractedMath {
        masked_markdown: out,
        segments,
    }
}

/// Returns true if `s` is an opening math placeholder tag `<span data-mdlab-math="N">`.
pub(crate) fn is_math_placeholder_open(s: &str) -> bool {
    let trimmed = s.trim();
    let Some(rest) = trimmed.strip_prefix("<span data-mdlab-math=\"") else {
        return false;
    };
    let Some(digits) = rest.strip_suffix("\">") else {
        return false;
    };
    !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
}

/// Returns true if `s` is an exact internal math placeholder generated by [`extract_math_segments`].
pub(crate) fn is_math_placeholder(s: &str) -> bool {
    let trimmed = s.trim();
    let Some(rest) = trimmed.strip_prefix("<span data-mdlab-math=\"") else {
        return false;
    };
    let Some(digits) = rest.strip_suffix("\"></span>") else {
        return false;
    };
    !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
}

/// Restores extracted math segments in rendered HTML in a single O(N) pass.
pub fn restore_math_placeholders(html: &str, segments: &[MathSegment]) -> String {
    if segments.is_empty() {
        return html.to_owned();
    }
    const PREFIX: &str = "<span data-mdlab-math=\"";
    const SUFFIX: &str = "\"></span>";

    let mut result = String::with_capacity(html.len() + segments.len() * 64);
    let mut cursor = 0;

    while let Some(rel) = html[cursor..].find(PREFIX) {
        let start = cursor + rel;
        result.push_str(&html[cursor..start]);

        let id_start = start + PREFIX.len();
        if let Some(end_rel) = html[id_start..].find(SUFFIX) {
            let id_str = &html[id_start..id_start + end_rel];
            if let Ok(id) = id_str.parse::<usize>() {
                if let Some(seg) = segments.get(id) {
                    let display_attr = if seg.display { "display" } else { "inline" };
                    let class_name = if seg.display {
                        "mdlab-math mdlab-math-display"
                    } else {
                        "mdlab-math mdlab-math-inline"
                    };
                    let escaped_tex = escape_html(&seg.tex);
                    result.push_str(&format!(
                        "<span class=\"{class_name}\" data-math-id=\"{}\" data-math-display=\"{display_attr}\" data-math-tex=\"{escaped_tex}\">{escaped_tex}</span>",
                        seg.id
                    ));
                    cursor = id_start + end_rel + SUFFIX.len();
                    continue;
                }
            }
        }

        result.push_str(PREFIX);
        cursor = id_start;
    }

    result.push_str(&html[cursor..]);
    result
}

fn count_newlines(slice: &str) -> usize {
    slice.bytes().filter(|&b| b == b'\n').count()
}

fn push_segment(
    segments: &mut Vec<MathSegment>,
    start_id: usize,
    tex: &str,
    display: bool,
    line: usize,
) -> usize {
    let id = start_id + segments.len();
    segments.push(MathSegment {
        id,
        tex: tex.to_owned(),
        display,
        line,
    });
    id
}

fn push_placeholder(out: &mut String, id: usize) {
    out.push_str(&format!("<span data-mdlab-math=\"{id}\"></span>"));
}

fn find_line_end(bytes: &[u8], start: usize) -> usize {
    let mut k = start;
    while k < bytes.len() && bytes[k] != b'\n' {
        k += 1;
    }
    if k < bytes.len() && bytes[k] == b'\n' {
        k + 1
    } else {
        k
    }
}

fn find_closing_delim<'a>(source: &'a str, start: usize, delim: &str) -> Option<(usize, &'a str)> {
    let rest = &source[start..];
    let pos = rest.find(delim)?;
    Some((start + pos + delim.len(), &rest[..pos]))
}

fn find_closing_inline_delim<'a>(
    source: &'a str,
    start: usize,
    delim: &str,
) -> Option<(usize, &'a str)> {
    let rest = &source[start..];
    let pos = rest.find(delim)?;
    let inner = &rest[..pos];
    if inner.contains('\n') {
        return None;
    }
    Some((start + pos + delim.len(), inner))
}

fn find_closing_dollars_display(source: &str, start: usize) -> Option<(usize, &str)> {
    let bytes = source.as_bytes();
    let mut i = start;
    while i + 1 < bytes.len() {
        if bytes[i] == b'\\' {
            i += 2;
            continue;
        }
        if bytes[i] == b'$' && bytes[i + 1] == b'$' {
            return Some((i + 2, &source[start..i]));
        }
        i += 1;
    }
    None
}

fn find_closing_inline_dollar(source: &str, start: usize) -> Option<(usize, &str)> {
    let bytes = source.as_bytes();
    if start >= bytes.len() {
        return None;
    }
    // Opening '$' cannot be followed by whitespace or newline or another '$'
    let first = bytes[start];
    if first == b' ' || first == b'\t' || first == b'\r' || first == b'\n' || first == b'$' {
        return None;
    }

    let mut i = start;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\n' {
            return None;
        }
        if b == b'\\' && i + 1 < bytes.len() {
            i += 2;
            continue;
        }
        if b == b'$' {
            // Closing '$' cannot be preceded by whitespace
            let prev = bytes[i - 1];
            if prev == b' ' || prev == b'\t' || prev == b'\r' {
                return None;
            }
            // Closing '$' cannot be immediately followed by an ASCII digit (e.g. $5 and $10)
            if i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit() {
                return None;
            }
            // Avoid matching $$
            if i + 1 < bytes.len() && bytes[i + 1] == b'$' {
                return None;
            }
            let inner = &source[start..i];
            if inner.trim().is_empty() {
                return None;
            }
            return Some((i + 1, inner));
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_inline_and_display_and_skips_currency_and_code() {
        let md = "Cost is $5 and $10.\n\nInline $E = mc^2$ and \\(a_i + b_j\\).\n\n```\n$not_math$\n```\n\n$$\n\\begin{align}x &= 1\\end{align}\n$$\n\n\\[y = x^2\\]\n";
        let extracted = extract_math_segments(md);
        assert_eq!(extracted.segments.len(), 4);
        assert_eq!(extracted.segments[0].tex, "E = mc^2");
        assert!(!extracted.segments[0].display);
        assert_eq!(extracted.segments[1].tex, "a_i + b_j");
        assert!(!extracted.segments[1].display);
        assert!(extracted.segments[2].display);
        assert!(extracted.segments[2].tex.contains("\\begin{align}"));
        assert!(extracted.segments[3].display);
        assert_eq!(extracted.segments[3].tex, "y = x^2");
        assert!(extracted.masked_markdown.contains("$5 and $10"));
        assert!(extracted.masked_markdown.contains("$not_math$"));
    }
}
