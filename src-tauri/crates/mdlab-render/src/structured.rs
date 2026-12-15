use std::collections::{HashMap, HashSet};
use std::io;
use std::path::Path;
use std::sync::OnceLock;

use comrak::html::{format_document_with_formatter, format_node_default, ChildRendering, Context};
use comrak::nodes::{AstNode, NodeValue};
use comrak::{parse_document, Arena, Options};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::RenderError;
use crate::math::{
    escape_html, extract_math_segments_with_offset, is_math_placeholder, is_math_placeholder_open,
    MathSegment,
};

const DEFAULT_QUIZ_SCHEMA: &str = include_str!("../../../../schemas/quiz.schema.json");

/// Configuration for a YAML-backed fenced code block validated against a JSON Schema.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuredBlockConfig {
    /// Fenced code info/language tag (e.g. `"quiz"`).
    pub language: String,
    /// JSON Schema (Draft 2020-12) document used to validate the YAML body.
    pub schema_json: String,
}

impl StructuredBlockConfig {
    pub fn new(language: impl Into<String>, schema_json: impl Into<String>) -> Self {
        Self {
            language: language.into(),
            schema_json: schema_json.into(),
        }
    }

    /// Loads a structured block schema from a JSON Schema file on disk.
    pub fn from_schema_file(language: impl Into<String>, path: &Path) -> Result<Self, RenderError> {
        let schema_json = std::fs::read_to_string(path)?;
        Ok(Self {
            language: language.into(),
            schema_json,
        })
    }
}

/// Default structured fenced block definitions (includes `quiz`).
pub fn default_structured_blocks() -> Vec<StructuredBlockConfig> {
    vec![StructuredBlockConfig::new("quiz", DEFAULT_QUIZ_SCHEMA)]
}

/// Validation issue recorded for an invalid structured fenced block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuredBlockIssue {
    pub language: String,
    pub line: usize,
    pub message: String,
}

/// Pre-rendered HTML fragment for a structured fenced `CodeBlock` node, keyed by node pointer.
#[derive(Debug, Clone)]
pub(crate) struct StructuredRenderMeta {
    pub html_body: String,
}

fn node_key<'a>(node: &'a AstNode<'a>) -> usize {
    node as *const AstNode<'a> as usize
}

fn default_quiz_validator() -> Result<&'static jsonschema::Validator, String> {
    static VALIDATOR: OnceLock<Result<jsonschema::Validator, String>> = OnceLock::new();
    let res = VALIDATOR.get_or_init(|| {
        let schema: Value = serde_json::from_str(DEFAULT_QUIZ_SCHEMA)
            .map_err(|e| format!("Invalid bundled quiz schema JSON: {e}"))?;
        jsonschema::draft202012::new(&schema)
            .map_err(|e| format!("Invalid bundled quiz schema: {e}"))
    });
    res.as_ref().map_err(Clone::clone)
}

fn compile_validator(schema_json: &str) -> Result<jsonschema::Validator, String> {
    let schema: Value =
        serde_json::from_str(schema_json).map_err(|e| format!("Invalid JSON Schema: {e}"))?;
    jsonschema::draft202012::new(&schema).map_err(|e| format!("Invalid JSON Schema: {e}"))
}

/// Walks the AST for fenced code blocks matching `configs`, validates their YAML against
/// the configured JSON Schema (and quiz semantics), renders their final HTML (extracting
/// math into `math_segments`), and returns pre-rendered HTML keyed by AST node pointer.
pub(crate) fn prepare_structured_blocks_in_ast<'a>(
    root: &'a AstNode<'a>,
    configs: &[StructuredBlockConfig],
    comrak_options: &Options<'_>,
    math_segments: &mut Vec<MathSegment>,
    issues_out: &mut Vec<StructuredBlockIssue>,
) -> io::Result<HashMap<usize, StructuredRenderMeta>> {
    let mut map = HashMap::new();
    if configs.is_empty() {
        return Ok(map);
    }

    let mut seen_quiz_ids: HashSet<String> = HashSet::new();

    for node in root.descendants() {
        let borrowed = node.data.borrow();
        let NodeValue::CodeBlock(ref code) = borrowed.value else {
            continue;
        };
        if !code.fenced {
            continue;
        }
        let lang_token = code.info.split_whitespace().next().unwrap_or("");
        if lang_token.is_empty() {
            continue;
        }
        let Some(cfg) = configs
            .iter()
            .find(|c| c.language.eq_ignore_ascii_case(lang_token))
        else {
            continue;
        };

        let line = borrowed.sourcepos.start.line;
        let sourcepos_attr = if comrak_options.render.sourcepos && line > 0 {
            format!(" data-sourcepos=\"{}\"", borrowed.sourcepos)
        } else {
            String::new()
        };
        let literal = code.literal.clone();
        let lang_lower = lang_token.to_ascii_lowercase();
        drop(borrowed);

        let rendered = render_structured_block(
            &lang_lower,
            &cfg.schema_json,
            &literal,
            line,
            &sourcepos_attr,
            comrak_options,
            math_segments,
            &mut seen_quiz_ids,
            issues_out,
        )?;
        map.insert(
            node_key(node),
            StructuredRenderMeta {
                html_body: rendered,
            },
        );
    }

    Ok(map)
}

#[allow(clippy::too_many_arguments)]
fn render_structured_block(
    lang: &str,
    schema_json: &str,
    yaml_body: &str,
    line: usize,
    sourcepos_attr: &str,
    comrak_options: &Options<'_>,
    math_segments: &mut Vec<MathSegment>,
    seen_quiz_ids: &mut HashSet<String>,
    issues_out: &mut Vec<StructuredBlockIssue>,
) -> io::Result<String> {
    let mut errors = Vec::new();

    let parsed_value = match yaml_serde::from_str::<Value>(yaml_body) {
        Ok(val) if val.is_null() => Some(Value::Object(Map::new())),
        Ok(val) => Some(val),
        Err(err) => {
            errors.push(format!("YAML syntax error: {err}"));
            None
        }
    };

    if let Some(ref value) = parsed_value {
        let validation_res = if schema_json == DEFAULT_QUIZ_SCHEMA {
            default_quiz_validator().map(|v| collect_schema_errors(v, value))
        } else {
            compile_validator(schema_json).map(|v| collect_schema_errors(&v, value))
        };

        match validation_res {
            Ok(mut schema_errs) => errors.append(&mut schema_errs),
            Err(schema_err) => errors.push(schema_err),
        }

        if lang == "quiz" {
            collect_quiz_semantic_errors(value, seen_quiz_ids, &mut errors);
        }
    }

    if !errors.is_empty() {
        for msg in &errors {
            issues_out.push(StructuredBlockIssue {
                language: lang.to_owned(),
                line,
                message: msg.clone(),
            });
        }
        return Ok(render_error_block(lang, yaml_body, sourcepos_attr, &errors));
    }

    let value = parsed_value.unwrap_or_else(|| Value::Object(Map::new()));
    let seg_start = math_segments.len();
    let rendered =
        if lang == "quiz" || (value.get("question").is_some() && value.get("type").is_some()) {
            render_quiz_block(&value, sourcepos_attr, comrak_options, math_segments)?
        } else {
            render_generic_structured_block(
                lang,
                &value,
                sourcepos_attr,
                comrak_options,
                math_segments,
            )?
        };
    for seg in &mut math_segments[seg_start..] {
        seg.line = line.max(1);
    }
    Ok(rendered)
}

fn collect_schema_errors(validator: &jsonschema::Validator, value: &Value) -> Vec<String> {
    validator
        .iter_errors(value)
        .map(|err| {
            let path = err.instance_path().to_string();
            let clean_path = if path.is_empty() {
                "(root)"
            } else {
                path.trim_start_matches('/')
            };
            format!("{clean_path}: {err}")
        })
        .collect()
}

fn collect_quiz_semantic_errors(
    value: &Value,
    seen_quiz_ids: &mut HashSet<String>,
    errors: &mut Vec<String>,
) {
    let Some(obj) = value.as_object() else {
        return;
    };
    if let Some(id) = obj.get("id").and_then(Value::as_str) {
        if !seen_quiz_ids.insert(id.to_owned()) {
            errors.push(format!("id: duplicate question id '{id}' in this file"));
        }
    }

    let q_type = obj.get("type").and_then(Value::as_str).unwrap_or("");
    let options_len = obj.get("options").and_then(Value::as_array).map(Vec::len);

    if let Some(len) = options_len {
        if q_type == "single-choice" {
            if let Some(ans) = obj.get("answer").and_then(Value::as_i64) {
                if ans < 1 || (ans as usize) > len {
                    errors.push(format!("answer: answer {ans} is outside the {len} options"));
                }
            }
        } else if q_type == "multiple-select" {
            if let Some(answers) = obj.get("answer").and_then(Value::as_array) {
                for item in answers {
                    if let Some(ans) = item.as_i64() {
                        if ans < 1 || (ans as usize) > len {
                            errors
                                .push(format!("answer: answer {ans} is outside the {len} options"));
                        }
                    }
                }
            }
        }
    }
}

fn render_error_block(
    lang: &str,
    yaml_body: &str,
    sourcepos_attr: &str,
    errors: &[String],
) -> String {
    let mut out = String::new();
    let escaped_lang = escape_html(lang);
    out.push_str(&format!(
        "<div class=\"mdlab-structured-error\" data-structured-lang=\"{escaped_lang}\"{sourcepos_attr}>\
         <div class=\"mdlab-structured-error-title\">Invalid <code>{escaped_lang}</code> block</div>\
         <ul class=\"mdlab-structured-error-list\">"
    ));
    for err in errors {
        out.push_str("<li>");
        out.push_str(&escape_html(err));
        out.push_str("</li>");
    }
    out.push_str("</ul><pre lang=\"");
    out.push_str(&escaped_lang);
    out.push_str("\"><code>");
    out.push_str(&escape_html(yaml_body));
    out.push_str("</code></pre></div>");
    out
}

fn render_quiz_block(
    value: &Value,
    sourcepos_attr: &str,
    comrak_options: &Options<'_>,
    math_segments: &mut Vec<MathSegment>,
) -> io::Result<String> {
    let obj = value.as_object();
    let id = obj
        .and_then(|o| o.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let q_type = obj
        .and_then(|o| o.get("type"))
        .and_then(Value::as_str)
        .unwrap_or("question");
    let question = obj
        .and_then(|o| o.get("question"))
        .and_then(Value::as_str)
        .unwrap_or("");

    let type_label = match q_type {
        "single-choice" => "Single Choice",
        "multiple-select" => "Multiple Select",
        "true-false" => "True / False",
        "numeric" => "Numeric",
        "short-text" => "Short Text",
        "matching" => "Matching",
        other => other,
    };

    let mut out = format!(
        "<div class=\"mdlab-quiz\" data-quiz-id=\"{}\" data-quiz-type=\"{}\"{sourcepos_attr}>",
        escape_html(id),
        escape_html(q_type)
    );
    out.push_str("<div class=\"mdlab-quiz-header\">");
    out.push_str(&format!(
        "<span class=\"mdlab-quiz-badge\">{}</span>",
        escape_html(type_label)
    ));
    if !id.is_empty() {
        out.push_str(&format!(
            "<span class=\"mdlab-quiz-id\">{}</span>",
            escape_html(id)
        ));
    }
    if let Some(points) = obj.and_then(|o| o.get("points")).and_then(Value::as_f64) {
        let pts = if points.fract() == 0.0 {
            format!(
                "{} pt{}",
                points as i64,
                if points as i64 == 1 { "" } else { "s" }
            )
        } else {
            format!("{points} pts")
        };
        out.push_str(&format!("<span class=\"mdlab-quiz-points\">{pts}</span>"));
    }
    out.push_str("</div>");

    let q_html = render_fragment(question, false, comrak_options, math_segments)?;
    out.push_str("<div class=\"mdlab-quiz-question\">");
    out.push_str(&q_html);
    out.push_str("</div>");

    match q_type {
        "single-choice" | "multiple-select" => {
            if let Some(options) = obj.and_then(|o| o.get("options")).and_then(Value::as_array) {
                out.push_str(&format!(
                    "<ol class=\"mdlab-quiz-options mdlab-quiz-{}\">",
                    escape_html(q_type)
                ));
                for (idx, opt) in options.iter().enumerate() {
                    let opt_text = opt.as_str().unwrap_or("");
                    let opt_html = render_fragment(opt_text, true, comrak_options, math_segments)?;
                    out.push_str(&format!(
                        "<li class=\"mdlab-quiz-option\" data-option-index=\"{}\">{opt_html}</li>",
                        idx + 1
                    ));
                }
                out.push_str("</ol>");
            }
        }
        "true-false" => {
            out.push_str(
                "<div class=\"mdlab-quiz-options mdlab-quiz-true-false\">\
                 <span class=\"mdlab-quiz-choice\">True</span>\
                 <span class=\"mdlab-quiz-choice\">False</span>\
                 </div>",
            );
        }
        "numeric" => {
            let unit = obj
                .and_then(|o| o.get("unit"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if unit.is_empty() {
                out.push_str("<div class=\"mdlab-quiz-input-hint\">Numeric answer</div>");
            } else {
                out.push_str(&format!(
                    "<div class=\"mdlab-quiz-input-hint\">Numeric answer (unit: <code>{}</code>)</div>",
                    escape_html(unit)
                ));
            }
        }
        "short-text" => {
            out.push_str("<div class=\"mdlab-quiz-input-hint\">Short text answer</div>");
        }
        "matching" => {
            if let Some(pairs) = obj.and_then(|o| o.get("pairs")).and_then(Value::as_array) {
                out.push_str("<ul class=\"mdlab-quiz-pairs\">");
                for pair in pairs {
                    let left = pair.get("left").and_then(Value::as_str).unwrap_or("");
                    let right = pair.get("right").and_then(Value::as_str).unwrap_or("");
                    let left_html = render_fragment(left, true, comrak_options, math_segments)?;
                    let right_html = render_fragment(right, true, comrak_options, math_segments)?;
                    out.push_str(&format!(
                        "<li class=\"mdlab-quiz-pair\">\
                         <span class=\"mdlab-quiz-left\">{left_html}</span>\
                         <span class=\"mdlab-quiz-arrow\">→</span>\
                         <span class=\"mdlab-quiz-right\">{right_html}</span>\
                         </li>"
                    ));
                }
                out.push_str("</ul>");
            }
        }
        _ => {}
    }

    if let Some(hint) = obj.and_then(|o| o.get("hint")).and_then(Value::as_str) {
        if !hint.trim().is_empty() {
            let hint_html = render_fragment(hint, false, comrak_options, math_segments)?;
            out.push_str(&format!(
                "<details class=\"mdlab-quiz-hint\"><summary>Hint</summary><div class=\"mdlab-quiz-detail-body\">{hint_html}</div></details>"
            ));
        }
    }

    if let Some(answer_summary) = format_quiz_answer(value, q_type) {
        out.push_str(&format!(
            "<details class=\"mdlab-quiz-answer\"><summary>Answer</summary><div class=\"mdlab-quiz-detail-body\">{answer_summary}</div></details>"
        ));
    }

    if let Some(explanation) = obj
        .and_then(|o| o.get("explanation"))
        .and_then(Value::as_str)
    {
        if !explanation.trim().is_empty() {
            let exp_html = render_fragment(explanation, false, comrak_options, math_segments)?;
            out.push_str(&format!(
                "<details class=\"mdlab-quiz-explanation\"><summary>Explanation</summary><div class=\"mdlab-quiz-detail-body\">{exp_html}</div></details>"
            ));
        }
    }

    out.push_str("</div>");
    Ok(out)
}

fn format_quiz_answer(value: &Value, q_type: &str) -> Option<String> {
    let obj = value.as_object()?;
    match q_type {
        "single-choice" => {
            let idx = obj.get("answer")?.as_i64()?;
            Some(format!("Option {idx}"))
        }
        "multiple-select" => {
            let arr = obj.get("answer")?.as_array()?;
            let joined = arr
                .iter()
                .filter_map(Value::as_i64)
                .map(|i| format!("Option {i}"))
                .collect::<Vec<_>>()
                .join(", ");
            Some(escape_html(&joined))
        }
        "true-false" => {
            let b = obj.get("answer")?.as_bool()?;
            Some(if b { "True" } else { "False" }.to_owned())
        }
        "numeric" => {
            let num = obj.get("answer")?;
            let unit = obj
                .get("unit")
                .and_then(Value::as_str)
                .map(|u| format!(" {}", escape_html(u)))
                .unwrap_or_default();
            Some(format!(
                "<code>{}</code>{unit}",
                escape_html(&num.to_string())
            ))
        }
        "short-text" => {
            let accepted = obj.get("accepted")?.as_array()?;
            let joined = accepted
                .iter()
                .filter_map(Value::as_str)
                .map(escape_html)
                .collect::<Vec<_>>()
                .join(", ");
            Some(joined)
        }
        "matching" => Some("See matching pairs above.".to_owned()),
        _ => None,
    }
}

fn render_generic_structured_block(
    lang: &str,
    value: &Value,
    sourcepos_attr: &str,
    comrak_options: &Options<'_>,
    math_segments: &mut Vec<MathSegment>,
) -> io::Result<String> {
    let escaped_lang = escape_html(lang);
    let mut out = format!(
        "<div class=\"mdlab-structured-block mdlab-structured-{escaped_lang}\"{sourcepos_attr}>\
         <div class=\"mdlab-structured-header\">{escaped_lang}</div>"
    );
    out.push_str(&render_structured_value(
        value,
        comrak_options,
        math_segments,
    )?);
    out.push_str("</div>");
    Ok(out)
}

fn render_structured_value(
    value: &Value,
    comrak_options: &Options<'_>,
    math_segments: &mut Vec<MathSegment>,
) -> io::Result<String> {
    match value {
        Value::Object(map) => {
            let mut out = String::from("<dl class=\"mdlab-structured-fields\">");
            for (k, v) in map {
                out.push_str("<dt>");
                out.push_str(&escape_html(k));
                out.push_str("</dt><dd>");
                out.push_str(&render_structured_value(v, comrak_options, math_segments)?);
                out.push_str("</dd>");
            }
            out.push_str("</dl>");
            Ok(out)
        }
        Value::Array(items) => {
            let mut out = String::from("<ul class=\"mdlab-structured-list\">");
            for item in items {
                out.push_str("<li>");
                out.push_str(&render_structured_value(
                    item,
                    comrak_options,
                    math_segments,
                )?);
                out.push_str("</li>");
            }
            out.push_str("</ul>");
            Ok(out)
        }
        Value::String(text) => render_fragment(text, true, comrak_options, math_segments),
        Value::Null => Ok(String::new()),
        other => Ok(escape_html(&other.to_string())),
    }
}

fn render_fragment(
    markdown: &str,
    inline_only: bool,
    base_options: &Options<'_>,
    math_segments: &mut Vec<MathSegment>,
) -> io::Result<String> {
    let extracted = extract_math_segments_with_offset(markdown, math_segments.len());
    math_segments.extend(extracted.segments);

    let mut opts = base_options.clone();
    opts.render.sourcepos = false;
    opts.extension.front_matter_delimiter = None;
    opts.extension.header_ids = None;

    let arena = Arena::new();
    let root = parse_document(&arena, &extracted.masked_markdown, &opts);
    let mut bytes = Vec::new();
    format_document_with_formatter(
        root,
        &opts,
        &mut bytes,
        &comrak::Plugins::default(),
        format_fragment_node,
    )?;

    let raw = String::from_utf8_lossy(&bytes);
    let trimmed = raw.trim();
    if inline_only {
        if let Some(inner) = trimmed
            .strip_prefix("<p>")
            .and_then(|s| s.strip_suffix("</p>"))
        {
            if !inner.contains("</p>") {
                return Ok(inner.to_owned());
            }
        }
    }
    Ok(trimmed.to_owned())
}

fn format_fragment_node<'a>(
    context: &mut Context,
    node: &'a AstNode<'a>,
    entering: bool,
) -> io::Result<ChildRendering> {
    if entering {
        let borrowed = node.data.borrow();
        if let NodeValue::HtmlInline(ref literal) = borrowed.value {
            let is_open = is_math_placeholder(literal) || is_math_placeholder_open(literal);
            let is_close = literal == "</span>"
                && node.previous_sibling().is_some_and(|prev| {
                    matches!(
                        prev.data.borrow().value,
                        NodeValue::HtmlInline(ref lit) if is_math_placeholder_open(lit)
                    )
                });
            if is_open || is_close {
                use std::io::Write;
                context.write_all(literal.as_bytes())?;
                return Ok(ChildRendering::Skip);
            }
        }
    }
    format_node_default(context, node, entering)
}
