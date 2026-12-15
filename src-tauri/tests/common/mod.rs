/// Normalizes line endings so fixtures and goldens compare identically on all platforms.
pub fn normalize_newlines(value: &str) -> String {
    value.replace("\r\n", "\n")
}

/// Normalizes `<pre>` attribute order because comrak stores those attributes in a
/// `HashMap`, whose iteration order is not stable between processes. No other
/// part of the rendered HTML is reordered.
pub fn canonicalize_html(value: &str) -> String {
    let normalized = normalize_newlines(value);
    let mut out = String::with_capacity(normalized.len());
    let mut cursor = 0;

    while let Some(rel) = normalized[cursor..].find("<pre ") {
        let start = cursor + rel;
        out.push_str(&normalized[cursor..start]);
        if let Some(end_rel) = normalized[start..].find('>') {
            let tag = &normalized[start + 5..start + end_rel];
            let mut attrs: Vec<&str> = tag.split_whitespace().collect();
            attrs.sort_unstable();
            out.push_str("<pre ");
            out.push_str(&attrs.join(" "));
            out.push('>');
            cursor = start + end_rel + 1;
        } else {
            out.push_str(&normalized[start..]);
            return out;
        }
    }
    out.push_str(&normalized[cursor..]);
    out
}
