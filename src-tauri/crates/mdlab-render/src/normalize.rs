/// Sorts attributes on generated `<pre>` tags so HTML output is deterministic.
///
/// Comrak stores `<pre>` attributes in a `HashMap`, so when both `lang` and
/// `data-sourcepos` are present their order varies between processes. Attribute
/// order has no semantic meaning, but stable output is required for byte-exact
/// golden files and build-tool comparisons.
pub(crate) fn normalize_pre_attributes(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0;

    while let Some(rel) = html[cursor..].find("<pre") {
        let start = cursor + rel;
        out.push_str(&html[cursor..start]);

        let attrs_start = start + "<pre".len();
        let next = html[attrs_start..].chars().next();
        if !matches!(next, Some(ch) if ch.is_ascii_whitespace() || ch == '>') {
            out.push_str("<pre");
            cursor = attrs_start;
            continue;
        }

        let Some(end_rel) = html[attrs_start..].find('>') else {
            out.push_str(&html[start..]);
            return out;
        };
        let end = attrs_start + end_rel;
        let raw_attrs = &html[attrs_start..end];

        if raw_attrs.trim_end().ends_with('/') {
            out.push_str(&html[start..=end]);
            cursor = end + 1;
            continue;
        }

        let mut attrs = split_attributes(raw_attrs);
        let is_generated_code_block = attrs.len() > 1
            && attrs.iter().all(|attr| {
                let name = attr.split('=').next().unwrap_or_default();
                name == "lang" || name == "data-sourcepos"
            });
        if is_generated_code_block {
            attrs.sort_unstable();
            out.push_str("<pre");
            for attr in attrs {
                out.push(' ');
                out.push_str(attr);
            }
            out.push('>');
        } else {
            out.push_str(&html[start..=end]);
        }

        cursor = end + 1;
    }

    out.push_str(&html[cursor..]);
    out
}

fn split_attributes(input: &str) -> Vec<&str> {
    let mut attrs = Vec::new();
    let mut start: Option<usize> = None;
    let mut quote: Option<u8> = None;

    for (index, byte) in input.bytes().enumerate() {
        match quote {
            Some(open) if byte == open => quote = None,
            Some(_) => {}
            None if byte == b'"' || byte == b'\'' => {
                quote = Some(byte);
                start.get_or_insert(index);
            }
            None if byte.is_ascii_whitespace() => {
                if let Some(attr_start) = start.take() {
                    attrs.push(&input[attr_start..index]);
                }
            }
            None => {
                start.get_or_insert(index);
            }
        }
    }

    if let Some(attr_start) = start {
        attrs.push(&input[attr_start..]);
    }
    attrs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_pre_attributes_into_a_stable_order() {
        let input = "<pre lang=\"rust\" data-sourcepos=\"1:1-3:3\"><code>x</code></pre>";
        assert_eq!(
            normalize_pre_attributes(input),
            "<pre data-sourcepos=\"1:1-3:3\" lang=\"rust\"><code>x</code></pre>"
        );
    }

    #[test]
    fn is_idempotent_and_leaves_other_tags_alone() {
        let input = "<div lang=\"x\" data-sourcepos=\"1:1-1:2\"><pre lang=\"rust\">x</pre></div>";
        let once = normalize_pre_attributes(input);
        assert_eq!(once, normalize_pre_attributes(&once));
        assert!(once.starts_with("<div lang=\"x\" data-sourcepos="));
        assert!(once.contains("<pre lang=\"rust\">x</pre>"));
    }

    #[test]
    fn keeps_quoted_spaces_inside_an_attribute() {
        let input = "<pre lang=\"two words\" data-sourcepos=\"1:1-1:2\">x</pre>";
        assert_eq!(
            normalize_pre_attributes(input),
            "<pre data-sourcepos=\"1:1-1:2\" lang=\"two words\">x</pre>"
        );
    }

    #[test]
    fn leaves_raw_html_pre_attributes_in_author_order() {
        let input = "<pre class=\"example\" data-kind=\"raw\"><code>x</code></pre>";
        assert_eq!(normalize_pre_attributes(input), input);
    }
}
