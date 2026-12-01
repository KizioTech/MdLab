pub mod callouts;
pub mod frontmatter;
pub mod math;

use comrak::nodes::{AstNode, NodeValue};
use comrak::{format_html, parse_document, Anchorizer, Arena, Options};
use serde::Serialize;

use crate::error::AppError;
use crate::render::callouts::transform_callouts;
use crate::render::frontmatter::{
    parse_yaml_front_matter, render_front_matter_card, FrontMatterEntry,
};
use crate::render::math::{extract_math_segments, restore_math_placeholders, MathSegment};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TocItem {
    pub level: u8,
    pub text: String,
    pub id: String,
    pub line: usize,
}

/// Output of rendering a Markdown document to HTML plus math segments, TOC, front matter, and metrics.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderResult {
    pub html: String,
    pub math_segments: Vec<MathSegment>,
    pub toc: Vec<TocItem>,
    pub front_matter: Vec<FrontMatterEntry>,
    pub word_count: usize,
    pub char_count: usize,
    pub line_count: usize,
}

/// Builds the default CommonMark + GFM options used by MarkdownLab.
pub fn build_comrak_options() -> Options<'static> {
    let mut options = Options::default();
    options.extension.strikethrough = true;
    options.extension.tagfilter = true;
    options.extension.table = true;
    options.extension.autolink = true;
    options.extension.tasklist = true;
    options.extension.footnotes = true;
    options.extension.header_ids = Some(String::new());
    options.extension.front_matter_delimiter = Some("---".to_owned());

    options.parse.smart = false;
    options.render.unsafe_ = true;
    options.render.github_pre_lang = true;
    options.render.sourcepos = true;
    options
}

/// Renders Markdown into HTML with AST-extracted TOC, YAML front matter card, callouts, and sourcepos.
pub fn render_markdown(source: &str) -> Result<RenderResult, AppError> {
    let extracted = extract_math_segments(source);
    let options = build_comrak_options();
    let arena = Arena::new();
    let root = parse_document(&arena, &extracted.masked_markdown, &options);

    let front_matter = extract_front_matter(root);
    let toc = extract_toc(root);

    let mut raw_html_bytes = Vec::new();
    format_html(root, &options, &mut raw_html_bytes)?;
    let raw_html = String::from_utf8_lossy(&raw_html_bytes).into_owned();

    let with_callouts = transform_callouts(&raw_html);
    let with_math = restore_math_placeholders(&with_callouts, &extracted.segments);
    let fm_card = render_front_matter_card(&front_matter);
    let html = if fm_card.is_empty() {
        with_math
    } else {
        format!("{fm_card}{with_math}")
    };

    let word_count = source.split_whitespace().count();
    let char_count = source.chars().count();
    let line_count = if source.is_empty() {
        1
    } else {
        source.lines().count()
    };

    Ok(RenderResult {
        html,
        math_segments: extracted.segments,
        toc,
        front_matter,
        word_count,
        char_count,
        line_count,
    })
}

fn extract_front_matter<'a>(root: &'a AstNode<'a>) -> Vec<FrontMatterEntry> {
    for node in root.children() {
        if let NodeValue::FrontMatter(ref fm_raw) = node.data.borrow().value {
            return parse_yaml_front_matter(fm_raw);
        }
    }
    Vec::new()
}

fn extract_toc<'a>(root: &'a AstNode<'a>) -> Vec<TocItem> {
    let mut items = Vec::new();
    let mut anchorizer = Anchorizer::new();

    for node in root.descendants() {
        let data = node.data.borrow();
        if let NodeValue::Heading(ref heading) = data.value {
            let mut text = String::new();
            collect_plain_text(node, &mut text);
            let clean = text.trim().to_owned();
            if !clean.is_empty() {
                let id = anchorizer.anchorize(clean.clone());
                items.push(TocItem {
                    level: heading.level,
                    text: clean,
                    id,
                    line: data.sourcepos.start.line,
                });
            }
        }
    }

    items
}

fn collect_plain_text<'a>(node: &'a AstNode<'a>, out: &mut String) {
    for child in node.children() {
        match child.data.borrow().value {
            NodeValue::Text(ref t) => out.push_str(t),
            NodeValue::Code(ref c) => out.push_str(&c.literal),
            NodeValue::SoftBreak | NodeValue::LineBreak => out.push(' '),
            _ => collect_plain_text(child, out),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_gfm_table_and_tasklist() {
        let md = "| A | B |\n|---|---|\n| 1 | 2 |\n\n- [x] Done\n- [ ] Todo\n";
        let res = render_markdown(md).expect("render should succeed");
        assert!(res.html.contains("<table"));
        assert!(res.html.contains("type=\"checkbox\""));
        assert_eq!(res.word_count, 18);
    }

    #[test]
    fn renders_heading_ids_and_toc() {
        let md = "# Hello World\n\n## Sub Section\n\n## Sub Section\n";
        let res = render_markdown(md).expect("render should succeed");
        assert!(res.html.contains("id=\"hello-world\""));
        assert_eq!(res.toc.len(), 3);
        assert_eq!(res.toc[0].id, "hello-world");
        assert_eq!(res.toc[1].id, "sub-section");
        assert_eq!(res.toc[2].id, "sub-section-1");
    }

    #[test]
    fn renders_front_matter_card_and_callout() {
        let md = "---\ntitle: Demo\ntags: [a, b]\n---\n\n> [!NOTE]\n> Helpful note.\n";
        let res = render_markdown(md).expect("render should succeed");
        assert!(res.html.contains("class=\"mdlab-frontmatter\""));
        assert!(res.html.contains("Demo"));
        assert!(res.html.contains("class=\"callout callout-note\""));
        assert_eq!(res.front_matter.len(), 2);
    }

    #[test]
    fn preserves_latex_underscores_and_brackets() {
        let md = "Equation \\(a_i + b_j = c_{ij}\\) and \\[f(x) = x^2\\].\n";
        let res = render_markdown(md).expect("render should succeed");
        assert_eq!(res.math_segments.len(), 2);
        assert!(res.html.contains("data-math-tex=\"a_i + b_j = c_{ij}\""));
        assert!(res.html.contains("data-math-tex=\"f(x) = x^2\""));
    }
}
