use std::path::{Path, PathBuf};

use crate::render::math::escape_html;

const STANDALONE_BASE_CSS: &str = r#"
:root {
  color-scheme: light;
  --bg: #ffffff;
  --surface: #f8fafc;
  --border: #e2e8f0;
  --text: #0f172a;
  --muted: #475569;
  --accent: #2563eb;
  --code-bg: #f1f5f9;
  --h1: #1d4ed8;
  --h2: #0369a1;
  --h3: #0f766e;
  --h4: #4338ca;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 36px 24px 64px;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 16px;
  line-height: 1.7;
}
.markdown-body {
  max-width: 820px;
  margin: 0 auto;
}
.markdown-body h1 { color: var(--h1); border-bottom: 1px solid var(--border); padding-bottom: 0.3em; }
.markdown-body h2 { color: var(--h2); border-bottom: 1px solid var(--border); padding-bottom: 0.22em; }
.markdown-body h3 { color: var(--h3); }
.markdown-body h4, .markdown-body h5, .markdown-body h6 { color: var(--h4); }
.markdown-body a { color: var(--accent); }
.markdown-body code {
  font-family: "Cascadia Code", "Fira Code", Consolas, monospace;
  font-size: 0.88em;
  background: var(--code-bg);
  padding: 0.15em 0.4em;
  border-radius: 4px;
}
.markdown-body pre, .code-block-shell {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-x: auto;
  margin: 1em 0;
}
.markdown-body pre { padding: 14px 16px; }
.code-block-header {
  display: flex;
  justify-content: space-between;
  padding: 5px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  color: var(--muted);
}
.code-copy-btn { display: none; }
.code-block-shell pre { border: none; margin: 0; background: transparent; }
.markdown-body pre code { background: transparent; padding: 0; }
.markdown-body table { border-collapse: collapse; width: fit-content; max-width: 100%; margin: 1.1em auto; display: block; overflow-x: auto; }
.markdown-body th, .markdown-body td { border: 1px solid var(--border); padding: 8px 12px; }
.markdown-body th { background: var(--surface); }
.markdown-body blockquote {
  margin: 1em 0;
  padding: 0.4em 1em;
  border-left: 4px solid var(--accent);
  background: rgba(37, 99, 235, 0.08);
}
.mdlab-frontmatter {
  margin: 0 0 1.5em;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}
.fm-header { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--muted); margin-bottom: 6px; }
.fm-grid { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0; font-size: 13px; }
.fm-key { font-weight: 600; color: var(--muted); }
.fm-val { margin: 0; }
.fm-tags { display: flex; flex-wrap: wrap; gap: 5px; }
.fm-tag { font-size: 11px; padding: 1px 8px; border-radius: 999px; background: rgba(37,99,235,0.1); color: var(--accent); }
.callout {
  --callout-color: #2563eb;
  margin: 1.15em 0;
  padding: 0;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--callout-color) 28%, var(--border));
  border-left: 4px solid var(--callout-color);
  background: color-mix(in srgb, var(--callout-color) 4%, var(--bg));
  overflow: hidden;
}
.callout-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 700;
  color: var(--callout-color);
  background: color-mix(in srgb, var(--callout-color) 11%, var(--bg));
  border-bottom: 1px solid color-mix(in srgb, var(--callout-color) 18%, transparent);
}
.callout-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--callout-color);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.callout-title-text { text-transform: none; font-weight: 600; font-size: 14px; color: var(--text); }
.callout-body { padding: 12px 14px; }
.callout-body > :first-child { margin-top: 0; }
.callout-body > :last-child { margin-bottom: 0; }
details.callout > summary.callout-title { cursor: pointer; list-style: none; }
details.callout > summary.callout-title::-webkit-details-marker { display: none; }
details.callout > summary.callout-title::before { content: "▸"; font-size: 12px; color: var(--callout-color); }
details.callout[open] > summary.callout-title::before { content: "▾"; }
details.callout:not([open]) > summary.callout-title { border-bottom-color: transparent; }
.callout-warning, .callout-question { --callout-color: #d97706; }
.callout-caution { --callout-color: #dc2626; }
.callout-tip, .callout-example, .callout-solution { --callout-color: #059669; }
.callout-important, .callout-theorem { --callout-color: #7c3aed; }
.callout-definition { --callout-color: #0284c7; }
.callout-proof { --callout-color: #64748b; }
.mdlab-quiz, .mdlab-structured-block { margin: 1.1em 0; padding: 14px 16px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
.mdlab-quiz-header, .mdlab-structured-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 12px; }
.mdlab-quiz-badge, .mdlab-structured-header { font-weight: 700; text-transform: uppercase; color: var(--accent); }
.mdlab-quiz-id { font-family: monospace; font-size: 11px; color: var(--muted); }
.mdlab-quiz-points { margin-left: auto; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: rgba(37,99,235,0.1); color: var(--accent); }
.mdlab-quiz-hint, .mdlab-quiz-answer, .mdlab-quiz-explanation { margin-top: 8px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); font-size: 13px; }
.mdlab-quiz-hint > summary, .mdlab-quiz-answer > summary, .mdlab-quiz-explanation > summary { cursor: pointer; font-weight: 600; }
.mdlab-structured-error { margin: 1.1em 0; padding: 12px 14px; border: 1px solid #dc2626; border-left: 4px solid #dc2626; border-radius: 8px; background: rgba(220,38,38,0.08); }
.mdlab-structured-error-title { font-weight: 700; color: #dc2626; margin-bottom: 6px; }
.mdlab-math-display { display: block; text-align: center; margin: 1em 0; }
.katex-html { display: none; }
.mdlab-table-toolbar, .preview-insert-table-btn { display: none !important; }
.mdlab-tex-svg svg, .mdlab-mermaid svg, .markdown-body img { max-width: 100%; height: auto; }
.markdown-body [align="left"] { text-align: left; }
.markdown-body [align="center"] { text-align: center; }
.markdown-body [align="right"] { text-align: right; }
.markdown-body [align="justify"] { text-align: justify; }
.markdown-body img, .markdown-body video { display: block; max-width: 100%; height: auto; margin-left: auto; margin-right: auto; }
.markdown-body [align="center"] img,
.markdown-body [align="center"] video { display: block; margin-left: auto; margin-right: auto; }
.markdown-body [align="right"] img,
.markdown-body [align="right"] video { display: block; margin-left: auto; margin-right: 0; }
.markdown-body [align="left"] img,
.markdown-body [align="left"] video { display: block; margin-left: 0; margin-right: auto; }
.markdown-body [align="center"] table { margin-left: auto; margin-right: auto; }
.markdown-body [align="right"] table { margin-left: auto; margin-right: 0; }
.markdown-body [align="left"] table { margin-left: 0; margin-right: auto; }
.markdown-body figure { margin: 1.2em 0; text-align: center; }
.markdown-body figure > p { margin: 0; }
.markdown-body figcaption { margin-top: 0.45em; font-size: 0.9em; font-style: italic; color: var(--muted); }
@media print {
  body { padding: 0; font-size: 11pt; }
  .markdown-body { max-width: none; }
  pre, blockquote, .callout, .mdlab-mermaid, .mdlab-quiz, .mdlab-structured-block, .mdlab-math-display, .mdlab-tex-svg, .katex-display, mjx-container[display="true"], figure, img, table { break-inside: avoid; page-break-inside: avoid; }
  h1, h2, h3, h4, h5, h6 { break-after: avoid; page-break-after: avoid; }
}
"#;

/// Builds a self-contained standalone HTML5 document with inlined styles and math support.
pub fn build_standalone_html(title: &str, body_html: &str, extra_css: Option<&str>) -> String {
    let safe_title = escape_html(title);
    let custom_css = extra_css.unwrap_or("");
    format!(
        "<!doctype html>\n\
         <html lang=\"en\">\n\
         <head>\n\
           <meta charset=\"utf-8\">\n\
           <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n\
           <title>{safe_title}</title>\n\
           <style>\n{STANDALONE_BASE_CSS}\n{custom_css}\n</style>\n\
         </head>\n\
         <body>\n\
           <article class=\"markdown-body\">\n{body_html}\n</article>\n\
         </body>\n\
         </html>\n"
    )
}

/// Turns local `<img>` sources into `data:` URIs so exported HTML is portable.
///
/// The preview rewrites local images to `asset.localhost` URLs, so both those
/// URLs and plain relative/absolute paths are resolved here. Remote and `data:`
/// sources are left untouched.
pub fn inline_local_images(html: &str, base_dir: Option<&Path>) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;

    while let Some(index) = rest.find("<img") {
        out.push_str(&rest[..index]);
        let after = &rest[index..];
        let end = match after.find('>') {
            Some(end) => end + 1,
            None => {
                out.push_str(after);
                return out;
            }
        };
        out.push_str(&rewrite_img_tag(&after[..end], base_dir));
        rest = &after[end..];
    }

    out.push_str(rest);
    out
}

fn rewrite_img_tag(tag: &str, base_dir: Option<&Path>) -> String {
    let Some(src_index) = tag.find("src=") else {
        return tag.to_owned();
    };
    let value_start = src_index + 4;
    let bytes = tag.as_bytes();
    let Some(&quote) = bytes.get(value_start) else {
        return tag.to_owned();
    };
    if quote != b'"' && quote != b'\'' {
        return tag.to_owned();
    }
    let value_begin = value_start + 1;
    let Some(rel_end) = tag[value_begin..].find(quote as char) else {
        return tag.to_owned();
    };
    let value_end = value_begin + rel_end;
    let src = &tag[value_begin..value_end];

    match local_image_data_uri(src, base_dir) {
        Some(uri) => format!("{}{}{}", &tag[..value_begin], uri, &tag[value_end..]),
        None => tag.to_owned(),
    }
}

const MAX_INLINE_IMAGE_BYTES: u64 = 10 * 1024 * 1024;

fn local_image_data_uri(src: &str, base_dir: Option<&Path>) -> Option<String> {
    let value = src.trim();
    if value.is_empty() || value.starts_with("data:") {
        return None;
    }

    let lower = value.to_ascii_lowercase();
    let path = if lower.starts_with("http://asset.localhost/") {
        decode_asset_path(&value["http://asset.localhost/".len()..])
    } else if lower.starts_with("https://asset.localhost/") {
        decode_asset_path(&value["https://asset.localhost/".len()..])
    } else if lower.starts_with("asset://localhost/") {
        decode_asset_path(&value["asset://localhost/".len()..])
    } else if lower.starts_with("http://")
        || lower.starts_with("https://")
        || value.starts_with("//")
    {
        return None;
    } else if lower.starts_with("file://") {
        let mut rest = &value["file://".len()..];
        if rest
            .get(..9)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("localhost"))
            && rest.as_bytes().get(9) == Some(&b'/')
        {
            rest = &rest[9..];
        }
        let mut decoded = String::from_utf8_lossy(&percent_decode(rest)).into_owned();
        if decoded.starts_with('/')
            && decoded.as_bytes().get(2) == Some(&b':')
            && decoded
                .as_bytes()
                .get(1)
                .is_some_and(u8::is_ascii_alphabetic)
        {
            decoded.remove(0);
        }
        PathBuf::from(decoded)
    } else {
        let (without_query, _) = split_query(value);
        let decoded = String::from_utf8_lossy(&percent_decode(without_query)).into_owned();
        let candidate = PathBuf::from(decoded);
        if candidate.is_absolute() {
            candidate
        } else {
            base_dir?.join(candidate)
        }
    };

    let meta = std::fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_INLINE_IMAGE_BYTES {
        return None;
    }
    let data = std::fs::read(&path).ok()?;
    let mime = mime_for_path(&path);
    Some(format!("data:{mime};base64,{}", base64_encode(&data)))
}

fn decode_asset_path(encoded: &str) -> PathBuf {
    let decoded = String::from_utf8_lossy(&percent_decode(encoded)).into_owned();
    PathBuf::from(decoded)
}

fn split_query(value: &str) -> (&str, &str) {
    let end = value.find(['?', '#']).unwrap_or(value.len());
    (&value[..end], &value[end..])
}

fn percent_decode(input: &str) -> Vec<u8> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
            {
                out.push(high * 16 + low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    out
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn mime_for_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "tif" | "tiff" => "image/tiff",
        _ => "application/octet-stream",
    }
}

fn base64_encode(data: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(ALPHABET[((triple >> 18) & 0x3f) as usize] as char);
        out.push(ALPHABET[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(ALPHABET[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(ALPHABET[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_encoding_matches_standard_padding() {
        assert_eq!(base64_encode(b"Man"), "TWFu");
        assert_eq!(base64_encode(b"Ma"), "TWE=");
        assert_eq!(base64_encode(b"M"), "TQ==");
        assert_eq!(base64_encode(b""), "");
    }

    #[test]
    fn percent_decoding_handles_spaces_and_drive_letters() {
        assert_eq!(
            String::from_utf8_lossy(&percent_decode("C%3A%5CUsers%5Cme%5Ca%20b.png")),
            "C:\\Users\\me\\a b.png"
        );
        assert_eq!(
            String::from_utf8_lossy(&percent_decode("100%25.png")),
            "100%.png"
        );
    }

    #[test]
    fn inlines_relative_images_and_leaves_remote_ones() {
        let dir = std::env::temp_dir().join(format!(
            "mdlab_html_test_{}_{}",
            std::process::id(),
            now_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let png = b"\x89PNG\r\n\x1a\n-test";
        std::fs::write(dir.join("picture.png"), png).expect("write png");

        let html = r#"<p><img src="picture.png"><img src="https://example.com/remote.png"></p>"#;
        let output = inline_local_images(html, Some(&dir));

        assert!(output.contains("data:image/png;base64,"));
        assert!(output.contains("https://example.com/remote.png"));
        assert!(output.contains(&format!("data:image/png;base64,{}", base64_encode(png))));

        let _ = std::fs::remove_dir_all(&dir);
    }

    fn now_nanos() -> u128 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0)
    }
}
