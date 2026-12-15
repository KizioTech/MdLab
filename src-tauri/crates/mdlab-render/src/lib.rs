pub mod callouts;
mod error;
pub mod frontmatter;
pub mod math;
pub mod math_engine;
mod normalize;
pub mod raw_html;
pub mod structured;

use comrak::nodes::{AstNode, NodeValue};
use comrak::{parse_document, Anchorizer, Arena, Options};
use serde::{Deserialize, Serialize};

pub use crate::callouts::{default_callouts, CalloutDefinition};
use crate::callouts::{format_html_with_custom_nodes, prepare_callouts_in_ast};
use crate::frontmatter::{parse_yaml_front_matter, render_front_matter_card, FrontMatterEntry};
use crate::math::{extract_math_segments, restore_math_placeholders, MathSegment};
use crate::math_engine::restore_math_html;
pub use crate::math_engine::{MathEngineConfig, MathEngineOutput, MathHtmlEngine, MathRenderIssue};
use crate::normalize::normalize_pre_attributes;
use crate::raw_html::{find_raw_html_hits, to_warnings};
pub use crate::raw_html::{sanitize_html, RawHtmlPolicy, RawHtmlWarning};
use crate::structured::prepare_structured_blocks_in_ast;
pub use crate::structured::{
    default_structured_blocks, StructuredBlockConfig, StructuredBlockIssue,
};
pub use error::RenderError;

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
    pub structured_issues: Vec<StructuredBlockIssue>,
    pub raw_html_warnings: Vec<RawHtmlWarning>,
    pub math_issues: Vec<MathRenderIssue>,
    pub word_count: usize,
    pub char_count: usize,
    pub line_count: usize,
}

/// How math expressions are represented in the rendered HTML.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MathOutputMode {
    /// Emit `.mdlab-math` placeholders for the editor to typeset.
    #[default]
    Placeholder,
    /// Emit finished math HTML. The engine is configured separately.
    Html,
}

/// Rendering options shared by the editor and build tooling.
///
/// The defaults reproduce MarkdownLab's original rendering behaviour exactly.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RenderOptions {
    /// Pass raw HTML through instead of escaping it.
    pub allow_raw_html: bool,
    /// Emit `data-sourcepos` attributes for editor scroll synchronisation.
    pub emit_source_positions: bool,
    /// Placeholder mode for the editor, or finished HTML for build output.
    pub math_output: MathOutputMode,
    /// Configurable list of blockquote callout definitions (`> [!TAG]`).
    pub callouts: Vec<CalloutDefinition>,
    /// Configurable YAML-backed fenced code block types validated against JSON Schemas.
    pub structured_blocks: Vec<StructuredBlockConfig>,
    /// Policy for handling raw HTML inside Markdown (`allow`, `warn`, or `reject`).
    pub raw_html_policy: RawHtmlPolicy,
    /// When raw HTML is allowed (or warned), strip unsafe tags/attributes such as `<script>` and `on*`.
    pub sanitize_raw_html: bool,
    /// Optional source file path included in raw HTML rejection/warning diagnostics.
    pub source_path: Option<String>,
    /// Optional math HTML engine used when `math_output == MathOutputMode::Html`.
    pub math_engine: Option<MathEngineConfig>,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            allow_raw_html: true,
            emit_source_positions: true,
            math_output: MathOutputMode::Placeholder,
            callouts: default_callouts(),
            structured_blocks: default_structured_blocks(),
            raw_html_policy: RawHtmlPolicy::Allow,
            sanitize_raw_html: false,
            source_path: None,
            math_engine: None,
        }
    }
}

impl RenderOptions {
    /// Preset for published/built output rather than the live editor.
    ///
    /// Raw HTML is escaped, source-position attributes are omitted, and math is
    /// rendered to finished HTML. Callers still need to wire up the math engine
    /// used by their build pipeline or set `math_engine`.
    pub fn publishing() -> Self {
        Self {
            allow_raw_html: false,
            emit_source_positions: false,
            math_output: MathOutputMode::Html,
            callouts: default_callouts(),
            structured_blocks: default_structured_blocks(),
            raw_html_policy: RawHtmlPolicy::Allow,
            sanitize_raw_html: true,
            source_path: None,
            math_engine: None,
        }
    }
}

/// Builds the CommonMark + GFM options used by MarkdownLab.
pub fn build_comrak_options(render_options: &RenderOptions) -> Options<'static> {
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
    options.render.unsafe_ = render_options.allow_raw_html;
    options.render.escape = !render_options.allow_raw_html;
    options.render.github_pre_lang = true;
    options.render.sourcepos = render_options.emit_source_positions;
    options
}

/// Renders Markdown using the default options.
pub fn render_markdown(source: &str) -> Result<RenderResult, RenderError> {
    render_markdown_with_options(source, &RenderOptions::default())
}

/// Renders Markdown into HTML with AST-extracted TOC, YAML front matter card, callouts, and sourcepos.
pub fn render_markdown_with_options(
    source: &str,
    options: &RenderOptions,
) -> Result<RenderResult, RenderError> {
    render_markdown_internal(source, options, None)
}

/// Renders Markdown using an explicit [`MathHtmlEngine`] when `options.math_output == MathOutputMode::Html`.
pub fn render_markdown_with_math_engine(
    source: &str,
    options: &RenderOptions,
    engine: &dyn MathHtmlEngine,
) -> Result<RenderResult, RenderError> {
    render_markdown_internal(source, options, Some(engine))
}

fn render_markdown_internal(
    source: &str,
    options: &RenderOptions,
    explicit_engine: Option<&dyn MathHtmlEngine>,
) -> Result<RenderResult, RenderError> {
    let extracted = extract_math_segments(source);
    let mut math_segments = extracted.segments;

    let comrak_options = build_comrak_options(options);
    let arena = Arena::new();
    let root = parse_document(&arena, &extracted.masked_markdown, &comrak_options);

    let front_matter = extract_front_matter(root);
    let toc = extract_toc(root);

    let raw_html_warnings = if options.allow_raw_html {
        match options.raw_html_policy {
            RawHtmlPolicy::Allow => Vec::new(),
            RawHtmlPolicy::Warn => {
                let hits = find_raw_html_hits(root);
                to_warnings(&hits, options.source_path.as_deref())
            }
            RawHtmlPolicy::Reject => {
                let hits = find_raw_html_hits(root);
                if let Some(first) = hits.into_iter().next() {
                    return Err(RenderError::RawHtmlRejected {
                        file: options.source_path.clone(),
                        line: first.line,
                        snippet: first.snippet,
                    });
                }
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };

    let callout_meta = prepare_callouts_in_ast(&arena, root, &options.callouts, &comrak_options)?;
    let mut structured_issues = Vec::new();
    let structured_meta = prepare_structured_blocks_in_ast(
        root,
        &options.structured_blocks,
        &comrak_options,
        &mut math_segments,
        &mut structured_issues,
    )?;

    if options.math_output == MathOutputMode::Html
        && !math_segments.is_empty()
        && explicit_engine.is_none()
        && options.math_engine.is_none()
    {
        return Err(RenderError::MathEngineUnavailable);
    }

    let mut raw_html = String::new();
    format_html_with_custom_nodes(
        root,
        &comrak_options,
        callout_meta,
        structured_meta,
        &mut raw_html,
    )?;
    let raw_html = normalize_pre_attributes(&raw_html);
    let raw_html = if options.allow_raw_html && options.sanitize_raw_html {
        sanitize_html(&raw_html)
    } else {
        raw_html
    };

    let (with_math, math_issues) = match options.math_output {
        MathOutputMode::Placeholder => (
            restore_math_placeholders(&raw_html, &math_segments),
            Vec::new(),
        ),
        MathOutputMode::Html => {
            if math_segments.is_empty() {
                (raw_html, Vec::new())
            } else if let Some(engine) = explicit_engine {
                let outputs = engine.render_batch(&math_segments)?;
                restore_math_html(&raw_html, &math_segments, &outputs, engine.name())
            } else if let Some(ref cfg) = options.math_engine {
                let (name, outputs) = cfg.render_batch(&math_segments)?;
                restore_math_html(&raw_html, &math_segments, &outputs, name)
            } else {
                return Err(RenderError::MathEngineUnavailable);
            }
        }
    };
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
        math_segments,
        toc,
        front_matter,
        structured_issues,
        raw_html_warnings,
        math_issues,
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

    #[test]
    fn default_options_match_editor_behaviour() {
        let options = RenderOptions::default();
        assert!(options.allow_raw_html);
        assert!(options.emit_source_positions);
        assert_eq!(options.math_output, MathOutputMode::Placeholder);
    }

    #[test]
    fn publishing_preset_targets_built_output() {
        let options = RenderOptions::publishing();
        assert!(!options.allow_raw_html);
        assert!(!options.emit_source_positions);
        assert_eq!(options.math_output, MathOutputMode::Html);
    }

    #[test]
    fn raw_html_can_be_escaped_instead_of_rendered() {
        let md = "Inline <span class=\"badge\">badge</span>.\n\n<div>Block</div>\n";
        let options = RenderOptions {
            allow_raw_html: false,
            ..RenderOptions::default()
        };
        let res = render_markdown_with_options(md, &options).expect("render should succeed");
        assert!(res.html.contains("&lt;span class=&quot;badge&quot;&gt;"));
        assert!(res.html.contains("&lt;div&gt;Block&lt;/div&gt;"));
        assert!(!res.html.contains("<span class=\"badge\">"));
    }

    #[test]
    fn source_positions_can_be_disabled() {
        let md = "# Heading\n\nParagraph.\n\n```rust\nlet x = 1;\n```\n";
        let options = RenderOptions {
            emit_source_positions: false,
            ..RenderOptions::default()
        };
        let res = render_markdown_with_options(md, &options).expect("render should succeed");
        assert!(!res.html.contains("data-sourcepos"));
        assert!(res.html.contains("<pre lang=\"rust\">"));
    }

    #[test]
    fn finished_math_html_requires_a_math_engine() {
        let options = RenderOptions {
            math_output: MathOutputMode::Html,
            ..RenderOptions::default()
        };
        let error = render_markdown_with_options("Inline $x^2$.", &options)
            .expect_err("finished math HTML needs an engine");
        assert!(matches!(error, RenderError::MathEngineUnavailable));
    }

    #[test]
    fn finished_math_html_without_math_renders_normally() {
        let options = RenderOptions {
            math_output: MathOutputMode::Html,
            ..RenderOptions::default()
        };
        let res = render_markdown_with_options("# No math\n", &options)
            .expect("documents without math need no engine");
        assert!(res.html.contains("<h1"));
    }

    #[test]
    fn renders_new_academic_callout_types_and_optional_titles() {
        let md = "\
> [!DEFINITION] The derivative
> $f'(x) = \\lim_{h \\to 0} \\frac{f(x+h)-f(x)}{h}$

> [!THEOREM] The $n$-th **Power Rule**
> $\\frac{d}{dx}x^n = n x^{n-1}$.

> [!PROOF]
> Expand $(x+h)^n$.

> [!EXAMPLE]
> Differentiate $x^3$.
";
        let res = render_markdown(md).expect("render should succeed");
        assert!(res.html.contains("class=\"callout callout-definition\""));
        assert!(res.html.contains("<span class=\"callout-badge\">Definition</span><span class=\"callout-title-text\">The derivative</span>"));
        assert!(res.html.contains("class=\"callout callout-theorem\""));
        assert!(res.html.contains("<strong>Power Rule</strong>"));
        assert!(res.html.contains("data-math-tex=\"n\""));
        assert!(res.html.contains("class=\"callout callout-proof\""));
        assert!(res.html.contains("class=\"callout callout-example\""));
    }

    #[test]
    fn renders_solution_following_question_as_collapsed_toggle_only_when_adjacent() {
        let adjacent = "\
> [!QUESTION]
> Differentiate $g(x) = 5x^2 + 7x$.

> [!SOLUTION] Step-by-step
> $g'(x) = 10x + 7$.
";
        let res = render_markdown(adjacent).expect("render should succeed");
        assert!(res.html.contains("<div class=\"callout callout-question\""));
        assert!(res
            .html
            .contains("<details class=\"callout callout-solution\""));
        assert!(!res
            .html
            .contains("<details class=\"callout callout-solution\" open"));
        assert!(res.html.contains("<summary class=\"callout-title\"><span class=\"callout-badge\">Solution</span><span class=\"callout-title-text\">Step-by-step</span></summary>"));

        let separated = "\
> [!QUESTION]
> Question 1.

A paragraph in between.

> [!SOLUTION]
> Standalone solution.
";
        let res_sep = render_markdown(separated).expect("render should succeed");
        assert!(!res_sep
            .html
            .contains("<details class=\"callout callout-solution\""));
        assert!(res_sep
            .html
            .contains("<div class=\"callout callout-solution\""));
    }

    #[test]
    fn callout_list_is_configurable_and_handles_nested_content() {
        let md = "\
> [!NOTE]
> Not enabled in custom config.

> [!CLAIM] Main claim
> - First item with $x^2$
> - Second item
>
> > [!NOTE]
> > Nested quote stays regular blockquote when NOTE disabled.
";
        let options = RenderOptions {
            callouts: vec![CalloutDefinition::new("CLAIM", "claim", "Claim")],
            allow_raw_html: false,
            ..RenderOptions::default()
        };
        let res = render_markdown_with_options(md, &options).expect("render should succeed");
        assert!(!res.html.contains("callout-note"));
        assert!(res.html.contains("<blockquote"));
        assert!(res.html.contains("class=\"callout callout-claim\""));
        assert!(res.html.contains("<span class=\"callout-badge\">Claim</span><span class=\"callout-title-text\">Main claim</span>"));
        assert!(res.html.contains("<ul"));
        assert!(res.html.contains("data-math-tex=\"x^2\""));
    }

    #[test]
    fn renders_valid_quiz_block_with_math_in_question_options_and_explanation() {
        let md = "\
Intro math $a + b$.

```quiz
id: diff-power-rule-1
type: single-choice
question: |
  What is $\\frac{d}{dx}x^2$?
options:
  - $x$
  - $2x$
  - $x^2$
answer: 2
points: 2
hint: Use the power rule $nx^{n-1}$.
explanation: |
  With $n = 2$, we get $2x$.
```
";
        let options = RenderOptions {
            allow_raw_html: false,
            ..RenderOptions::default()
        };
        let res = render_markdown_with_options(md, &options).expect("render should succeed");
        assert!(
            res.structured_issues.is_empty(),
            "{:?}",
            res.structured_issues
        );
        assert!(res.html.contains("class=\"mdlab-quiz\""));
        assert!(res.html.contains("data-quiz-id=\"diff-power-rule-1\""));
        assert!(res.html.contains("data-quiz-type=\"single-choice\""));
        assert!(res.html.contains("2 pts"));
        assert!(res.html.contains("data-math-tex=\"\\frac{d}{dx}x^2\""));
        assert!(res.html.contains("data-math-tex=\"2x\""));
        assert!(res.html.contains("data-math-tex=\"nx^{n-1}\""));
        assert!(res.html.contains("data-math-tex=\"n = 2\""));
        assert_eq!(res.math_segments.len(), 8);
    }

    #[test]
    fn renders_inline_errors_for_invalid_quiz_blocks() {
        let md = "\
```quiz
id: bad-q
type: single-choice
question: Pick one.
options:
  - $a$
  - $b$
answer: 5
```

```quiz
id: [unclosed
```
";
        let res = render_markdown(md).expect("render should succeed with inline errors");
        assert_eq!(res.structured_issues.len(), 2);
        assert!(res.html.contains("class=\"mdlab-structured-error\""));
        assert!(res.html.contains("answer 5 is outside the 2 options"));
        assert!(res.html.contains("YAML syntax error"));
        assert!(res.math_segments.is_empty());
    }

    #[test]
    fn supports_configurable_structured_block_tags_and_custom_schemas() {
        let schema = r#"{
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "additionalProperties": false,
          "required": ["front", "back"],
          "properties": {
            "front": { "type": "string", "minLength": 1 },
            "back": { "type": "string", "minLength": 1 }
          }
        }"#;
        let md = "\
```flashcard
front: Derivative of $\\sin x$
back: $\\cos x$
```

```flashcard
front: Missing back field
```
";
        let options = RenderOptions {
            structured_blocks: vec![StructuredBlockConfig::new("flashcard", schema)],
            ..RenderOptions::default()
        };
        let res = render_markdown_with_options(md, &options).expect("render should succeed");
        assert!(res
            .html
            .contains("class=\"mdlab-structured-block mdlab-structured-flashcard\""));
        assert!(res.html.contains("data-math-tex=\"\\sin x\""));
        assert!(res.html.contains("data-math-tex=\"\\cos x\""));
        assert_eq!(res.structured_issues.len(), 1);
        assert!(res.html.contains("Invalid <code>flashcard</code> block"));
    }

    #[test]
    fn raw_html_policy_allow_warn_and_reject_modes() {
        let md = "# Title\n\nParagraph with $x^2$ and <span class=\"badge\">ok</span>.\n\n<div onclick=\"evil()\">Box</div>\n";

        // 1. Allow (with sanitization enabled)
        let allow_opts = RenderOptions {
            raw_html_policy: RawHtmlPolicy::Allow,
            sanitize_raw_html: true,
            ..RenderOptions::default()
        };
        let allow_res = render_markdown_with_options(md, &allow_opts).expect("allow succeeds");
        assert!(allow_res.raw_html_warnings.is_empty());
        assert!(allow_res.html.contains("<span class=\"badge\">ok</span>"));
        assert!(allow_res.html.contains("<div>Box</div>"));
        assert!(!allow_res.html.contains("onclick"));
        assert!(allow_res.html.contains("data-math-tex=\"x^2\""));

        // 2. Warn
        let warn_opts = RenderOptions {
            raw_html_policy: RawHtmlPolicy::Warn,
            source_path: Some("notes/intro.md".to_owned()),
            ..RenderOptions::default()
        };
        let warn_res = render_markdown_with_options(md, &warn_opts).expect("warn succeeds");
        assert_eq!(warn_res.raw_html_warnings.len(), 2);
        assert_eq!(warn_res.raw_html_warnings[0].line, 3);
        assert_eq!(warn_res.raw_html_warnings[1].line, 5);
        assert_eq!(
            warn_res.raw_html_warnings[0].file.as_deref(),
            Some("notes/intro.md")
        );

        // 3. Reject
        let reject_opts = RenderOptions {
            raw_html_policy: RawHtmlPolicy::Reject,
            source_path: Some("notes/intro.md".to_owned()),
            ..RenderOptions::default()
        };
        let err = render_markdown_with_options(md, &reject_opts).expect_err("reject must fail");
        let msg = err.to_string();
        assert!(msg.contains("notes/intro.md:3"), "unexpected error: {msg}");

        // 4. Clean document with math passes under Reject
        let clean_md = "# Clean\n\nOnly math $a + b$ and > [!NOTE]\n> Safe.\n";
        let clean_res =
            render_markdown_with_options(clean_md, &reject_opts).expect("clean md passes reject");
        assert!(clean_res.html.contains("data-math-tex=\"a + b\""));
    }

    #[test]
    fn finished_math_html_mode_renders_via_katex_and_mathjax_and_reports_line_numbers() {
        let md = "# Equations\n\nValid inline $x^2 + 1$.\n\nBad expression $\\definitelyNotACommand$.\n\n$$\n\\frac{a}{b}\n$$\n";

        let katex_opts = RenderOptions {
            math_output: MathOutputMode::Html,
            math_engine: Some(MathEngineConfig::katex_node()),
            ..RenderOptions::publishing()
        };
        let katex_res =
            render_markdown_with_options(md, &katex_opts).expect("katex HTML render succeeds");
        assert!(katex_res.html.contains("class=\"katex\""));
        assert!(!katex_res.html.contains("data-math-tex="));
        assert_eq!(katex_res.math_issues.len(), 1);
        assert_eq!(katex_res.math_issues[0].line, 5);
        assert_eq!(katex_res.math_issues[0].engine, "katex");
        assert!(katex_res.html.contains("Math error (line 5):"));

        let mathjax_opts = RenderOptions {
            math_output: MathOutputMode::Html,
            math_engine: Some(MathEngineConfig::mathjax_node()),
            ..RenderOptions::publishing()
        };
        let mathjax_res =
            render_markdown_with_options(md, &mathjax_opts).expect("mathjax HTML render succeeds");
        assert!(mathjax_res.html.contains("<svg"));
        assert_eq!(mathjax_res.math_issues.len(), 1);
        assert_eq!(mathjax_res.math_issues[0].line, 5);
        assert_eq!(mathjax_res.math_issues[0].engine, "mathjax");
    }

    #[test]
    fn custom_in_process_math_engine_works_for_both_modes() {
        struct StubEngine;
        impl MathHtmlEngine for StubEngine {
            fn name(&self) -> &str {
                "stub"
            }
            fn render_batch(
                &self,
                segments: &[MathSegment],
            ) -> Result<Vec<MathEngineOutput>, RenderError> {
                Ok(segments
                    .iter()
                    .map(|s| {
                        if s.tex.contains("bad") {
                            MathEngineOutput {
                                id: s.id,
                                html: None,
                                error: Some("unsupported macro".to_owned()),
                            }
                        } else {
                            MathEngineOutput {
                                id: s.id,
                                html: Some(format!("<math>{}</math>", s.tex)),
                                error: None,
                            }
                        }
                    })
                    .collect())
            }
        }

        let md = "Line 1 $ok$\n\nLine 3 $bad$\n";
        let placeholder_res = render_markdown(md).expect("placeholder mode");
        assert!(placeholder_res.html.contains("data-math-tex=\"ok\""));
        assert_eq!(placeholder_res.math_segments[0].line, 1);
        assert_eq!(placeholder_res.math_segments[1].line, 3);

        let html_res = render_markdown_with_math_engine(
            md,
            &RenderOptions {
                math_output: MathOutputMode::Html,
                ..RenderOptions::default()
            },
            &StubEngine,
        )
        .expect("stub engine mode");
        assert!(html_res.html.contains("<math>ok</math>"));
        assert_eq!(html_res.math_issues.len(), 1);
        assert_eq!(html_res.math_issues[0].line, 3);
        assert!(html_res
            .html
            .contains("Math error (line 3): unsupported macro"));
    }
}
