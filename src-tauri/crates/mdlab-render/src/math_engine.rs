use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use crate::error::RenderError;
use crate::math::{escape_html, MathSegment};

/// Output for a single math expression returned by a [`MathHtmlEngine`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MathEngineOutput {
    pub id: usize,
    pub html: Option<String>,
    pub error: Option<String>,
}

/// Diagnostic recorded when a math engine cannot render an expression.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MathRenderIssue {
    pub id: usize,
    pub line: usize,
    pub tex: String,
    pub display: bool,
    pub engine: String,
    pub message: String,
}

/// Pluggable engine capable of rendering LaTeX math segments to finished HTML.
pub trait MathHtmlEngine {
    fn name(&self) -> &str;
    fn render_batch(&self, segments: &[MathSegment]) -> Result<Vec<MathEngineOutput>, RenderError>;
}

/// Built-in configurable math HTML engine backends for [`crate::MathOutputMode::Html`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum MathEngineConfig {
    /// Render expressions using `katex` via Node.js.
    KatexNode {
        #[serde(default)]
        node_bin: Option<String>,
        #[serde(default)]
        working_dir: Option<String>,
    },
    /// Render expressions to SVG using `mathjax-full` via Node.js.
    MathJaxNode {
        #[serde(default)]
        node_bin: Option<String>,
        #[serde(default)]
        working_dir: Option<String>,
    },
    /// Render expressions via an external executable speaking JSON over stdin/stdout:
    /// stdin: `{"items":[{"id":0,"tex":"...","display":false}]}`
    /// stdout: `{"results":[{"id":0,"html":"...","error":null}]}`
    ExternalCommand {
        program: String,
        #[serde(default)]
        args: Vec<String>,
        #[serde(default)]
        working_dir: Option<String>,
    },
}

impl MathEngineConfig {
    pub fn katex_node() -> Self {
        Self::KatexNode {
            node_bin: None,
            working_dir: None,
        }
    }

    pub fn mathjax_node() -> Self {
        Self::MathJaxNode {
            node_bin: None,
            working_dir: None,
        }
    }

    pub(crate) fn render_batch(
        &self,
        segments: &[MathSegment],
    ) -> Result<(&'static str, Vec<MathEngineOutput>), RenderError> {
        match self {
            Self::KatexNode {
                node_bin,
                working_dir,
            } => {
                let outputs = run_node_script(
                    node_bin.as_deref(),
                    working_dir.as_deref(),
                    KATEX_NODE_SCRIPT,
                    segments,
                )?;
                Ok(("katex", outputs))
            }
            Self::MathJaxNode {
                node_bin,
                working_dir,
            } => {
                let outputs = run_node_script(
                    node_bin.as_deref(),
                    working_dir.as_deref(),
                    MATHJAX_NODE_SCRIPT,
                    segments,
                )?;
                Ok(("mathjax", outputs))
            }
            Self::ExternalCommand {
                program,
                args,
                working_dir,
            } => {
                let outputs = run_json_command(
                    program,
                    args,
                    working_dir.as_deref().map(Path::new),
                    segments,
                )?;
                Ok(("external", outputs))
            }
        }
    }
}

#[derive(Serialize)]
struct BatchRequest<'a> {
    items: &'a [MathSegment],
}

#[derive(Deserialize)]
struct BatchResponse {
    results: Vec<MathEngineOutput>,
}

const KATEX_NODE_SCRIPT: &str = r#"
const fs = require("fs");
const katex = require("katex");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const results = (input.items || []).map((item) => {
  try {
    const html = katex.renderToString(item.tex, {
      displayMode: Boolean(item.display),
      throwOnError: true,
      strict: "ignore",
      trust: false
    });
    return { id: item.id, html, error: null };
  } catch (err) {
    return { id: item.id, html: null, error: err && err.message ? err.message : String(err) };
  }
});
process.stdout.write(JSON.stringify({ results }));
"#;

const MATHJAX_NODE_SCRIPT: &str = r#"
const fs = require("fs");
const { mathjax } = require("mathjax-full/js/mathjax.js");
const { TeX } = require("mathjax-full/js/input/tex.js");
const { SVG } = require("mathjax-full/js/output/svg.js");
const { liteAdaptor } = require("mathjax-full/js/adaptors/liteAdaptor.js");
const { RegisterHTMLHandler } = require("mathjax-full/js/handlers/html.js");
const { AllPackages } = require("mathjax-full/js/input/tex/AllPackages.js");

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const texInput = new TeX({
  packages: AllPackages.filter((p) => p !== "noundefined"),
  formatError: (_jax, err) => { throw err; }
});
const svgOutput = new SVG({ fontCache: "none" });
const doc = mathjax.document("", { InputJax: texInput, OutputJax: svgOutput });

const input = JSON.parse(fs.readFileSync(0, "utf8"));
const results = (input.items || []).map((item) => {
  try {
    const node = doc.convert(item.tex, { display: Boolean(item.display) });
    const html = adaptor.outerHTML(node);
    if (html.includes("data-mjx-error")) {
      const m = /data-mjx-error="([^"]+)"/.exec(html);
      return { id: item.id, html: null, error: m ? m[1] : "MathJax TeX error" };
    }
    return { id: item.id, html, error: null };
  } catch (err) {
    return { id: item.id, html: null, error: err && err.message ? err.message : String(err) };
  }
});
process.stdout.write(JSON.stringify({ results }));
"#;

fn find_node_modules_root() -> Option<PathBuf> {
    let mut dir = std::env::current_dir().ok()?;
    loop {
        if dir.join("node_modules").is_dir() {
            return Some(dir);
        }
        if !dir.pop() {
            break;
        }
    }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    for ancestor in manifest.ancestors() {
        if ancestor.join("node_modules").is_dir() {
            return Some(ancestor.to_path_buf());
        }
    }
    None
}

fn run_node_script(
    node_bin: Option<&str>,
    working_dir: Option<&str>,
    script: &str,
    segments: &[MathSegment],
) -> Result<Vec<MathEngineOutput>, RenderError> {
    let program = node_bin.unwrap_or("node");
    let cwd = working_dir
        .map(PathBuf::from)
        .or_else(find_node_modules_root);
    let args = vec!["-e".to_owned(), script.to_owned()];
    run_json_command(program, &args, cwd.as_deref(), segments)
}

fn run_json_command(
    program: &str,
    args: &[String],
    working_dir: Option<&Path>,
    segments: &[MathSegment],
) -> Result<Vec<MathEngineOutput>, RenderError> {
    let payload = serde_json::to_vec(&BatchRequest { items: segments }).map_err(|e| {
        RenderError::MathEngineFailed(format!("failed to serialize math input: {e}"))
    })?;

    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = working_dir {
        cmd.current_dir(dir);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| RenderError::MathEngineFailed(format!("could not spawn {program}: {e}")))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(&payload).map_err(|e| {
            RenderError::MathEngineFailed(format!("failed writing to {program} stdin: {e}"))
        })?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| RenderError::MathEngineFailed(format!("failed waiting on {program}: {e}")))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(RenderError::MathEngineFailed(format!(
            "{program} exited with {}: {}",
            output.status,
            stderr.trim()
        )));
    }

    let parsed: BatchResponse = serde_json::from_slice(&output.stdout)
        .map_err(|e| RenderError::MathEngineFailed(format!("invalid JSON from {program}: {e}")))?;
    Ok(parsed.results)
}

/// Replaces `<span data-mdlab-math="N"></span>` placeholders with finished math HTML
/// from the chosen engine, flagging any failed expression with its line number.
pub(crate) fn restore_math_html(
    html: &str,
    segments: &[MathSegment],
    outputs: &[MathEngineOutput],
    engine_name: &str,
) -> (String, Vec<MathRenderIssue>) {
    if segments.is_empty() {
        return (html.to_owned(), Vec::new());
    }

    let by_id: HashMap<usize, &MathEngineOutput> =
        outputs.iter().map(|out| (out.id, out)).collect();

    const PREFIX: &str = "<span data-mdlab-math=\"";
    const SUFFIX: &str = "\"></span>";

    let mut result = String::with_capacity(html.len() + segments.len() * 128);
    let mut issues = Vec::new();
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

                    match by_id.get(&seg.id).copied() {
                        Some(MathEngineOutput {
                            html: Some(ref rendered_html),
                            ..
                        }) => {
                            result.push_str(&format!(
                                "<span class=\"{class_name}\" data-math-id=\"{}\" data-math-display=\"{display_attr}\">{rendered_html}</span>",
                                seg.id
                            ));
                        }
                        other => {
                            let err_msg = other
                                .and_then(|o| o.error.clone())
                                .unwrap_or_else(|| "math engine produced no output".to_owned());
                            issues.push(MathRenderIssue {
                                id: seg.id,
                                line: seg.line,
                                tex: seg.tex.clone(),
                                display: seg.display,
                                engine: engine_name.to_owned(),
                                message: err_msg.clone(),
                            });
                            result.push_str(&format!(
                                "<span class=\"math-error-box\" data-math-line=\"{}\" title=\"{}\">Math error (line {}): {}</span>",
                                seg.line,
                                escape_html(&seg.tex),
                                seg.line,
                                escape_html(&err_msg)
                            ));
                        }
                    }
                    cursor = id_start + end_rel + SUFFIX.len();
                    continue;
                }
            }
        }

        result.push_str(PREFIX);
        cursor = id_start;
    }

    result.push_str(&html[cursor..]);
    (result, issues)
}
