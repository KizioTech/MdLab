use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{self, Write};

use comrak::html::{
    format_document_with_formatter, format_node_default, render_sourcepos, ChildRendering, Context,
};
use comrak::nodes::{AstNode, NodeValue};
use comrak::{Arena, Options};
use serde::{Deserialize, Serialize};

use crate::math::{is_math_placeholder, is_math_placeholder_open};
use crate::structured::StructuredRenderMeta;

/// Definition of a configurable blockquote callout (`> [!TAG]`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalloutDefinition {
    /// Tag identifier without brackets (e.g. `"NOTE"`, `"THEOREM"`).
    /// Values with `"[!...]"` brackets are also accepted.
    pub tag: String,
    /// CSS class suffix appended to `.callout-` (e.g. `"note"`, `"theorem"`).
    pub class_suffix: String,
    /// Default badge label rendered in `.callout-badge`.
    pub title: String,
}

impl CalloutDefinition {
    pub fn new(
        tag: impl Into<String>,
        class_suffix: impl Into<String>,
        title: impl Into<String>,
    ) -> Self {
        Self {
            tag: tag.into(),
            class_suffix: class_suffix.into(),
            title: title.into(),
        }
    }

    /// Returns the bare tag name without optional `[!` and `]` delimiters.
    pub fn normalized_tag(&self) -> &str {
        let trimmed = self.tag.trim();
        if let Some(inner) = trimmed.strip_prefix("[!").and_then(|s| s.strip_suffix(']')) {
            inner.trim()
        } else {
            trimmed
        }
    }
}

/// Default callout types supported by MarkdownLab and its publishing toolchain.
pub fn default_callouts() -> Vec<CalloutDefinition> {
    vec![
        CalloutDefinition::new("NOTE", "note", "Note"),
        CalloutDefinition::new("TIP", "tip", "Tip"),
        CalloutDefinition::new("IMPORTANT", "important", "Important"),
        CalloutDefinition::new("WARNING", "warning", "Warning"),
        CalloutDefinition::new("CAUTION", "caution", "Caution"),
        CalloutDefinition::new("INFO", "info", "Info"),
        CalloutDefinition::new("DEFINITION", "definition", "Definition"),
        CalloutDefinition::new("THEOREM", "theorem", "Theorem"),
        CalloutDefinition::new("PROOF", "proof", "Proof"),
        CalloutDefinition::new("EXAMPLE", "example", "Example"),
        CalloutDefinition::new("QUESTION", "question", "Question"),
        CalloutDefinition::new("SOLUTION", "solution", "Solution"),
    ]
}

#[derive(Debug, Clone)]
pub(crate) struct CalloutRenderMeta {
    pub class_suffix: String,
    pub badge_title: String,
    pub custom_title_html: Option<String>,
    pub collapsible: bool,
}

#[derive(Default)]
struct AstRenderState {
    callouts: HashMap<usize, CalloutRenderMeta>,
    structured: HashMap<usize, StructuredRenderMeta>,
}

thread_local! {
    static AST_RENDER_STATE: RefCell<Option<AstRenderState>> = const { RefCell::new(None) };
}

struct RenderStateGuard;

impl Drop for RenderStateGuard {
    fn drop(&mut self) {
        AST_RENDER_STATE.with(|slot| {
            *slot.borrow_mut() = None;
        });
    }
}

fn node_key<'a>(node: &'a AstNode<'a>) -> usize {
    node as *const AstNode<'a> as usize
}

/// Prepares AST callout nodes in-place (stripping `[!TAG]` and extracting optional same-line titles)
/// and returns metadata keyed by `BlockQuote` node pointer.
pub(crate) fn prepare_callouts_in_ast<'a>(
    arena: &'a Arena<AstNode<'a>>,
    root: &'a AstNode<'a>,
    definitions: &[CalloutDefinition],
    comrak_options: &Options<'_>,
) -> io::Result<HashMap<usize, CalloutRenderMeta>> {
    let mut map = HashMap::new();
    process_container(arena, root, definitions, comrak_options, &mut map)?;
    Ok(map)
}

const BODY_TRIM_MARKER: &str = "<!--mdlab-callout-body-->\n";

/// Formats a prepared AST into HTML, rendering callout and structured block nodes with custom markup.
pub(crate) fn format_html_with_custom_nodes<'a>(
    root: &'a AstNode<'a>,
    comrak_options: &Options<'_>,
    callouts: HashMap<usize, CalloutRenderMeta>,
    structured: HashMap<usize, StructuredRenderMeta>,
    output: &mut String,
) -> io::Result<()> {
    AST_RENDER_STATE.with(|slot| {
        *slot.borrow_mut() = Some(AstRenderState {
            callouts,
            structured,
        });
    });
    let _guard = RenderStateGuard;
    let mut bytes = Vec::new();
    format_document_with_formatter(
        root,
        comrak_options,
        &mut bytes,
        &comrak::Plugins::default(),
        format_node_with_callouts,
    )?;
    let raw = String::from_utf8_lossy(&bytes);
    *output = raw.replace(BODY_TRIM_MARKER, "");
    Ok(())
}

fn is_math_placeholder_inline_node<'a>(node: &'a AstNode<'a>) -> bool {
    let borrowed = node.data.borrow();
    let NodeValue::HtmlInline(ref literal) = borrowed.value else {
        return false;
    };
    if is_math_placeholder(literal) || is_math_placeholder_open(literal) {
        return true;
    }
    if literal == "</span>" {
        if let Some(prev) = node.previous_sibling() {
            if let NodeValue::HtmlInline(ref prev_lit) = prev.data.borrow().value {
                return is_math_placeholder_open(prev_lit);
            }
        }
    }
    false
}

fn format_node_with_callouts<'a>(
    context: &mut Context,
    node: &'a AstNode<'a>,
    entering: bool,
) -> io::Result<ChildRendering> {
    if entering && is_math_placeholder_inline_node(node) {
        if let NodeValue::HtmlInline(ref literal) = node.data.borrow().value {
            context.write_all(literal.as_bytes())?;
        }
        return Ok(ChildRendering::Skip);
    }
    match node.data.borrow().value {
        NodeValue::BlockQuote => {
            let meta = AST_RENDER_STATE.with(|slot| {
                slot.borrow()
                    .as_ref()
                    .and_then(|state| state.callouts.get(&node_key(node)).cloned())
            });
            if let Some(meta) = meta {
                return render_callout_node(context, node, &meta, entering);
            }
        }
        NodeValue::CodeBlock(_) => {
            let meta = AST_RENDER_STATE.with(|slot| {
                slot.borrow()
                    .as_ref()
                    .and_then(|state| state.structured.get(&node_key(node)).cloned())
            });
            if let Some(meta) = meta {
                if entering {
                    context.cr()?;
                    writeln!(context, "{}", meta.html_body)?;
                }
                return Ok(ChildRendering::Skip);
            }
        }
        NodeValue::HtmlBlock(ref hb) if entering && is_math_placeholder(&hb.literal) => {
            context.cr()?;
            context.write_all(hb.literal.as_bytes())?;
            return Ok(ChildRendering::Skip);
        }
        _ => {}
    }
    format_node_default(context, node, entering)
}

fn render_callout_node<'a>(
    context: &mut Context,
    node: &'a AstNode<'a>,
    meta: &CalloutRenderMeta,
    entering: bool,
) -> io::Result<ChildRendering> {
    let wrapper_tag = if meta.collapsible { "details" } else { "div" };
    let title_tag = if meta.collapsible { "summary" } else { "div" };

    if entering {
        context.cr()?;
        write!(
            context,
            "<{wrapper_tag} class=\"callout callout-{}\"",
            meta.class_suffix
        )?;
        render_sourcepos(context, node)?;
        write!(
            context,
            "><{title_tag} class=\"callout-title\"><span class=\"callout-badge\">{}</span>",
            meta.badge_title
        )?;
        if let Some(ref title_html) = meta.custom_title_html {
            write!(
                context,
                "<span class=\"callout-title-text\">{title_html}</span>"
            )?;
        }
        write!(
            context,
            "</{title_tag}><div class=\"callout-body\">{BODY_TRIM_MARKER}"
        )?;
    } else {
        context.cr()?;
        writeln!(context, "</div></{wrapper_tag}>")?;
    }

    Ok(ChildRendering::HTML)
}

fn process_container<'a>(
    arena: &'a Arena<AstNode<'a>>,
    parent: &'a AstNode<'a>,
    definitions: &[CalloutDefinition],
    comrak_options: &Options<'_>,
    out: &mut HashMap<usize, CalloutRenderMeta>,
) -> io::Result<()> {
    let children: Vec<&'a AstNode<'a>> = parent.children().collect();
    let mut prev_was_question = false;

    for child in children {
        let is_blockquote = matches!(child.data.borrow().value, NodeValue::BlockQuote);
        if is_blockquote {
            if let Some((def, custom_title_html)) =
                extract_callout_from_blockquote(arena, child, definitions, comrak_options)?
            {
                let tag = def.normalized_tag();
                let is_solution = tag.eq_ignore_ascii_case("SOLUTION")
                    || def.class_suffix.eq_ignore_ascii_case("solution");
                let is_question = tag.eq_ignore_ascii_case("QUESTION")
                    || def.class_suffix.eq_ignore_ascii_case("question");
                let collapsible = is_solution && prev_was_question;
                prev_was_question = is_question;

                out.insert(
                    node_key(child),
                    CalloutRenderMeta {
                        class_suffix: def.class_suffix.clone(),
                        badge_title: def.title.clone(),
                        custom_title_html,
                        collapsible,
                    },
                );
            } else {
                prev_was_question = false;
            }
        } else {
            prev_was_question = false;
        }

        process_container(arena, child, definitions, comrak_options, out)?;
    }

    Ok(())
}

fn extract_callout_from_blockquote<'a, 'd>(
    arena: &'a Arena<AstNode<'a>>,
    blockquote: &'a AstNode<'a>,
    definitions: &'d [CalloutDefinition],
    comrak_options: &Options<'_>,
) -> io::Result<Option<(&'d CalloutDefinition, Option<String>)>> {
    let Some(first_para) = blockquote.first_child() else {
        return Ok(None);
    };
    if !matches!(first_para.data.borrow().value, NodeValue::Paragraph) {
        return Ok(None);
    }
    let Some(first_inline) = first_para.first_child() else {
        return Ok(None);
    };

    let matched: Option<(&'d CalloutDefinition, String)> = {
        let borrowed = first_inline.data.borrow();
        match borrowed.value {
            NodeValue::Text(ref text) => {
                if let Some((def, after_bracket)) = match_callout_prefix(text, definitions) {
                    if after_bracket.is_empty() {
                        let valid_next = match first_inline.next_sibling() {
                            None => true,
                            Some(next) => matches!(
                                next.data.borrow().value,
                                NodeValue::SoftBreak | NodeValue::LineBreak
                            ),
                        };
                        if valid_next {
                            Some((def, String::new()))
                        } else {
                            None
                        }
                    } else {
                        Some((def, after_bracket.to_owned()))
                    }
                } else {
                    None
                }
            }
            _ => None,
        }
    };

    let Some((def, after_bracket)) = matched else {
        return Ok(None);
    };

    let title_para = arena.alloc(NodeValue::Paragraph.into());
    let after_colon = after_bracket.strip_prefix(':').unwrap_or(&after_bracket);
    let after_tag_ws = after_colon.trim_start_matches([' ', '\t']);

    if let Some((title_part, body_part)) = after_tag_ws.split_once('\n') {
        let title_clean = title_part.trim_end_matches('\r');
        if !title_clean.is_empty() {
            title_para.append(arena.alloc(NodeValue::Text(title_clean.to_owned()).into()));
        }
        if body_part.is_empty() {
            first_inline.detach();
        } else if let NodeValue::Text(ref mut text) = first_inline.data.borrow_mut().value {
            *text = body_part.to_owned();
        }
    } else {
        if !after_tag_ws.is_empty() {
            title_para.append(arena.alloc(NodeValue::Text(after_tag_ws.to_owned()).into()));
        }
        first_inline.detach();

        while let Some(sib) = first_para.first_child() {
            let is_break = matches!(
                sib.data.borrow().value,
                NodeValue::SoftBreak | NodeValue::LineBreak
            );
            sib.detach();
            if is_break {
                break;
            }
            title_para.append(sib);
        }
    }

    let custom_title_html = if title_para.first_child().is_some() {
        let temp_doc = arena.alloc(NodeValue::Document.into());
        temp_doc.append(title_para);
        render_inline_title(temp_doc, comrak_options)?
    } else {
        None
    };

    if first_para.first_child().is_none() {
        first_para.detach();
    }

    Ok(Some((def, custom_title_html)))
}

fn match_callout_prefix<'a, 'd>(
    text: &'a str,
    definitions: &'d [CalloutDefinition],
) -> Option<(&'d CalloutDefinition, &'a str)> {
    match_callout_prefix_with_html(text, definitions, false)
}

fn match_callout_prefix_with_html<'a, 'd>(
    text: &'a str,
    definitions: &'d [CalloutDefinition],
    allow_html_tag_boundary: bool,
) -> Option<(&'d CalloutDefinition, &'a str)> {
    let rest = text.trim_start().strip_prefix("[!")?;
    let close_idx = rest.find(']')?;
    let tag_name = &rest[..close_idx];
    if tag_name.is_empty() || tag_name.contains('\n') || tag_name.contains('\r') {
        return None;
    }
    let after_bracket = &rest[close_idx + 1..];
    let valid_boundary = matches!(
        after_bracket.as_bytes().first().copied(),
        None | Some(b' ' | b'\t' | b'\r' | b'\n' | b':')
    ) || (allow_html_tag_boundary && after_bracket.starts_with('<'));
    if !valid_boundary {
        return None;
    }
    let def = definitions
        .iter()
        .find(|d| d.normalized_tag().eq_ignore_ascii_case(tag_name))?;
    Some((def, after_bracket))
}

fn format_node_preserving_math<'a>(
    context: &mut Context,
    node: &'a AstNode<'a>,
    entering: bool,
) -> io::Result<ChildRendering> {
    if entering && is_math_placeholder_inline_node(node) {
        if let NodeValue::HtmlInline(ref literal) = node.data.borrow().value {
            context.write_all(literal.as_bytes())?;
        }
        return Ok(ChildRendering::Skip);
    }
    format_node_default(context, node, entering)
}

fn render_inline_title<'a>(
    title_para: &'a AstNode<'a>,
    comrak_options: &Options<'_>,
) -> io::Result<Option<String>> {
    let mut buf = Vec::new();
    format_document_with_formatter(
        title_para,
        comrak_options,
        &mut buf,
        &comrak::Plugins::default(),
        format_node_preserving_math,
    )?;
    let rendered = String::from_utf8_lossy(&buf);
    let inner = rendered
        .trim()
        .strip_prefix("<p>")
        .and_then(|s| s.strip_suffix("</p>"))
        .unwrap_or(rendered.trim())
        .trim();
    if inner.is_empty() {
        Ok(None)
    } else {
        Ok(Some(inner.to_owned()))
    }
}

/// Converts GitHub-style admonition blockquotes in pre-rendered HTML using the default
/// callout list. Kept for callers operating on HTML fragments; the primary renderer uses
/// AST-level callout transformation.
pub fn transform_callouts(html: &str) -> String {
    transform_callouts_with_definitions(html, &default_callouts())
}

/// Converts admonition blockquotes in pre-rendered HTML using a caller-supplied list.
pub fn transform_callouts_with_definitions(
    html: &str,
    definitions: &[CalloutDefinition],
) -> String {
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0;
    let mut prev_was_question = false;

    while let Some(rel_start) = html[cursor..].find("<blockquote") {
        let bq_start = cursor + rel_start;
        let between = &html[cursor..bq_start];
        if !between.trim().is_empty() {
            prev_was_question = false;
        }
        out.push_str(between);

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

        if let Some((kind, custom_title, transformed_inner)) =
            try_convert_callout(inner, definitions)
        {
            let tag = kind.normalized_tag();
            let is_solution = tag.eq_ignore_ascii_case("SOLUTION")
                || kind.class_suffix.eq_ignore_ascii_case("solution");
            let is_question = tag.eq_ignore_ascii_case("QUESTION")
                || kind.class_suffix.eq_ignore_ascii_case("question");
            let collapsible = is_solution && prev_was_question;
            prev_was_question = is_question;

            let wrapper = if collapsible { "details" } else { "div" };
            let title_tag = if collapsible { "summary" } else { "div" };
            let title_extra = custom_title
                .map(|t| format!("<span class=\"callout-title-text\">{t}</span>"))
                .unwrap_or_default();

            out.push_str(&format!(
                "<{wrapper} class=\"callout callout-{}\"{bq_attrs}>\
                 <{title_tag} class=\"callout-title\"><span class=\"callout-badge\">{}</span>{title_extra}</{title_tag}>\
                 <div class=\"callout-body\">{transformed_inner}</div>\
                 </{wrapper}>",
                kind.class_suffix, kind.title
            ));
        } else {
            prev_was_question = false;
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

fn try_convert_callout<'d>(
    inner: &str,
    definitions: &'d [CalloutDefinition],
) -> Option<(&'d CalloutDefinition, Option<String>, String)> {
    let trimmed = inner.trim_start();
    if !trimmed.starts_with("<p") {
        return None;
    }
    let p_open_end = trimmed.find('>')?;
    let p_tag_open = &trimmed[..=p_open_end];
    let after_p_open = &trimmed[p_open_end + 1..];

    let (matched_kind, after_bracket) =
        match_callout_prefix_with_html(after_p_open, definitions, true)?;
    let mut remainder = after_bracket
        .strip_prefix(':')
        .unwrap_or(after_bracket)
        .trim_start_matches([' ', '\t']);

    // Extract optional same-line title before `<br />`, `\n`, or `</p>`
    let line_end = [
        remainder.find("<br />"),
        remainder.find("<br/>"),
        remainder.find("<br>"),
        remainder.find('\n'),
        remainder.find("</p>"),
    ]
    .into_iter()
    .flatten()
    .min();

    let (custom_title, after_title) = match line_end {
        Some(idx) => {
            let t = remainder[..idx].trim_end_matches('\r').trim();
            let title_opt = if t.is_empty() {
                None
            } else {
                Some(t.to_owned())
            };
            (title_opt, &remainder[idx..])
        }
        None => (None, remainder),
    };

    remainder = after_title.trim_start_matches([' ', '\t', '\r', '\n']);
    if let Some(r) = remainder.strip_prefix("<br />") {
        remainder = r.trim_start_matches(['\r', '\n']);
    } else if let Some(r) = remainder.strip_prefix("<br/>") {
        remainder = r.trim_start_matches(['\r', '\n']);
    } else if let Some(r) = remainder.strip_prefix("<br>") {
        remainder = r.trim_start_matches(['\r', '\n']);
    }

    if let Some(after_empty_p) = remainder.strip_prefix("</p>") {
        return Some((
            matched_kind,
            custom_title,
            after_empty_p.trim_start().to_owned(),
        ));
    }

    Some((
        matched_kind,
        custom_title,
        format!("{p_tag_open}{remainder}"),
    ))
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

    #[test]
    fn supports_optional_title_and_solution_toggle_in_html_fallback() {
        let html = "<blockquote>\n<p>[!QUESTION]<br />\nSolve $x^2 = 4$.</p>\n</blockquote>\n<blockquote>\n<p>[!SOLUTION] Two roots<br />\n$x = \\pm 2$.</p>\n</blockquote>";
        let out = transform_callouts(html);
        assert!(out.contains("class=\"callout callout-question\""));
        assert!(out.contains("<details class=\"callout callout-solution\">"));
        assert!(out.contains("<summary class=\"callout-title\">"));
        assert!(out.contains("<span class=\"callout-title-text\">Two roots</span>"));
    }

    #[test]
    fn strips_tag_with_leading_spaces_or_colon_separator() {
        let md_spaces =
            ">  [!Definition] Continuity\n> A function is continuous if limits match.\n";
        let rendered_spaces =
            crate::render_markdown(md_spaces).expect("render with leading spaces");
        assert!(rendered_spaces
            .html
            .contains("class=\"callout callout-definition\""));
        assert!(rendered_spaces
            .html
            .contains("<span class=\"callout-badge\">Definition</span>"));
        assert!(rendered_spaces
            .html
            .contains("<span class=\"callout-title-text\">Continuity</span>"));
        assert!(!rendered_spaces.html.contains("[!Definition]"));

        let md_colon = "> [!Definition]: Continuity of functions\n> Body.\n";
        let rendered_colon = crate::render_markdown(md_colon).expect("render with colon");
        assert!(rendered_colon
            .html
            .contains("class=\"callout callout-definition\""));
        assert!(rendered_colon
            .html
            .contains("<span class=\"callout-title-text\">Continuity of functions</span>"));
        assert!(!rendered_colon.html.contains("[!Definition]"));
    }
}
