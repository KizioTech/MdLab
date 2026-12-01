use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::fs;
use tokio::process::Command;

use crate::error::AppError;
use crate::tex::detect::TexDetectionResult;

const TEX_TIMEOUT: Duration = Duration::from_secs(10);
static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TexRenderItem {
    pub id: String,
    pub tex: String,
    pub display: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TexRenderOutput {
    pub id: String,
    pub svg: Option<String>,
    pub error: Option<String>,
    pub cached: bool,
}

/// Manages in-memory and disk-backed SVG caching for native TeX expression renders.
pub struct TexCacheState {
    memory: Mutex<HashMap<String, String>>,
    cache_dir: Option<PathBuf>,
}

impl Default for TexCacheState {
    fn default() -> Self {
        let cache_dir = dirs::cache_dir().map(|d| d.join("MarkdownLab").join("tex_cache"));
        Self {
            memory: Mutex::new(HashMap::new()),
            cache_dir,
        }
    }
}

impl TexCacheState {
    fn get_cached(&self, key: &str) -> Option<String> {
        if let Ok(map) = self.memory.lock() {
            if let Some(svg) = map.get(key) {
                return Some(svg.clone());
            }
        }
        let disk_path = self.cache_dir.as_ref()?.join(format!("{key}.svg"));
        let svg = std::fs::read_to_string(disk_path).ok()?;
        if let Ok(mut map) = self.memory.lock() {
            map.insert(key.to_owned(), svg.clone());
        }
        Some(svg)
    }

    fn store_cached(&self, key: &str, svg: &str) {
        if let Ok(mut map) = self.memory.lock() {
            map.insert(key.to_owned(), svg.to_owned());
        }
        if let Some(ref dir) = self.cache_dir {
            if std::fs::create_dir_all(dir).is_ok() {
                let _ = std::fs::write(dir.join(format!("{key}.svg")), svg);
            }
        }
    }

    pub fn clear_cache(&self) -> Result<usize, AppError> {
        let mut count = 0;
        if let Ok(mut map) = self.memory.lock() {
            count = map.len();
            map.clear();
        }
        if let Some(ref dir) = self.cache_dir {
            if dir.is_dir() {
                std::fs::remove_dir_all(dir)?;
            }
        }
        Ok(count)
    }
}

struct TempDirGuard {
    path: PathBuf,
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

/// Computes a deterministic SHA-256 content hash for a TeX expression and environment.
pub fn compute_tex_cache_key(
    engine: &str,
    tex: &str,
    display: bool,
    macros: &str,
    preamble: &str,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(engine.as_bytes());
    hasher.update(b"\0");
    hasher.update(if display { b"D" } else { b"I" });
    hasher.update(b"\0");
    hasher.update(macros.as_bytes());
    hasher.update(b"\0");
    hasher.update(preamble.as_bytes());
    hasher.update(b"\0");
    hasher.update(tex.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

/// Wraps a math expression inside a clean standalone `article` TeX document.
pub fn build_tex_document(tex: &str, display: bool, macros: &str, preamble: &str) -> String {
    let body = wrap_math_body(tex, display);
    format!(
        "\\documentclass[10pt]{{article}}\n\
         \\usepackage[utf8]{{inputenc}}\n\
         \\usepackage{{amsmath,amssymb,amsfonts}}\n\
         {preamble}\n\
         {macros}\n\
         \\pagestyle{{empty}}\n\
         \\begin{{document}}\n\
         {body}\n\
         \\end{{document}}\n"
    )
}

fn wrap_math_body(tex: &str, display: bool) -> String {
    let trimmed = tex.trim();
    if trimmed.starts_with("\\begin{") {
        // Standalone math environments (align, gather, etc.) or display environments.
        if trimmed.starts_with("\\begin{align")
            || trimmed.starts_with("\\begin{gather")
            || trimmed.starts_with("\\begin{equation")
            || trimmed.starts_with("\\begin{multline")
            || trimmed.starts_with("\\begin{tikzpicture")
        {
            return trimmed.to_owned();
        }
    }
    if display {
        format!("\\[\n{trimmed}\n\\]")
    } else {
        format!("${trimmed}$")
    }
}

/// Renders a batch of math expressions via the detected native TeX engine + `dvisvgm` with caching.
pub async fn render_tex_batch(
    detection: &TexDetectionResult,
    cache: &TexCacheState,
    items: Vec<TexRenderItem>,
    macros: &str,
    preamble: &str,
) -> Vec<TexRenderOutput> {
    let Some(engine_name) = detection.preferred_engine.as_deref() else {
        return items
            .into_iter()
            .map(|item| TexRenderOutput {
                id: item.id,
                svg: None,
                error: Some("No native TeX engine + dvisvgm detected on this system.".to_owned()),
                cached: false,
            })
            .collect();
    };

    let (engine_bin, dvisvgm_bin) = match (engine_name, detection.dvisvgm.as_ref()) {
        ("xelatex", Some(d)) => (
            detection.xelatex.as_ref().map(|b| b.path.as_str()),
            d.path.as_str(),
        ),
        ("latex", Some(d)) => (
            detection.latex.as_ref().map(|b| b.path.as_str()),
            d.path.as_str(),
        ),
        ("pdflatex", Some(d)) => (
            detection.pdflatex.as_ref().map(|b| b.path.as_str()),
            d.path.as_str(),
        ),
        _ => (None, ""),
    };

    let Some(engine_path) = engine_bin else {
        return items
            .into_iter()
            .map(|item| TexRenderOutput {
                id: item.id,
                svg: None,
                error: Some("TeX executable path missing.".to_owned()),
                cached: false,
            })
            .collect();
    };

    let mut results = Vec::with_capacity(items.len());
    for item in items {
        let key = compute_tex_cache_key(engine_name, &item.tex, item.display, macros, preamble);
        if let Some(svg) = cache.get_cached(&key) {
            results.push(TexRenderOutput {
                id: item.id,
                svg: Some(svg),
                error: None,
                cached: true,
            });
            continue;
        }

        match render_single_tex(
            engine_name,
            engine_path,
            dvisvgm_bin,
            &item.tex,
            item.display,
            macros,
            preamble,
        )
        .await
        {
            Ok(svg) => {
                cache.store_cached(&key, &svg);
                results.push(TexRenderOutput {
                    id: item.id,
                    svg: Some(svg),
                    error: None,
                    cached: false,
                });
            }
            Err(err) => {
                results.push(TexRenderOutput {
                    id: item.id,
                    svg: None,
                    error: Some(err),
                    cached: false,
                });
            }
        }
    }

    results
}

async fn render_single_tex(
    engine_name: &str,
    engine_path: &str,
    dvisvgm_path: &str,
    tex: &str,
    display: bool,
    macros: &str,
    preamble: &str,
) -> Result<String, String> {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp_dir = std::env::temp_dir().join(format!("mdlab_tex_{}_{}", std::process::id(), seq));
    fs::create_dir_all(&temp_dir)
        .await
        .map_err(|e| format!("Failed to create TeX sandbox dir: {e}"))?;
    let _guard = TempDirGuard {
        path: temp_dir.clone(),
    };

    let tex_file = temp_dir.join("expr.tex");
    let source = build_tex_document(tex, display, macros, preamble);
    fs::write(&tex_file, source)
        .await
        .map_err(|e| format!("Failed to write TeX input: {e}"))?;

    let mut tex_args = vec![
        "-interaction=nonstopmode".to_owned(),
        "-halt-on-error".to_owned(),
        "-no-shell-escape".to_owned(),
    ];
    if engine_name == "xelatex" {
        tex_args.push("-no-pdf".to_owned());
    }
    tex_args.push("expr.tex".to_owned());

    let tex_out = run_with_timeout(engine_path, &tex_args, &temp_dir).await?;
    if !tex_out.success {
        return Err(extract_tex_error(&tex_out.combined_output));
    }

    let (intermediate, is_pdf) = match engine_name {
        "xelatex" => (temp_dir.join("expr.xdv"), false),
        "pdflatex" => (temp_dir.join("expr.pdf"), true),
        _ => (temp_dir.join("expr.dvi"), false),
    };

    if !intermediate.is_file() {
        return Err("TeX completed without producing DVI/XDV/PDF output.".to_owned());
    }

    let svg_file = temp_dir.join("expr.svg");
    let mut dvi_args = vec![
        "--no-fonts".to_owned(),
        "--exact".to_owned(),
        "-o".to_owned(),
        svg_file.to_string_lossy().into_owned(),
    ];
    if is_pdf {
        dvi_args.push("--pdf".to_owned());
    }
    dvi_args.push(intermediate.to_string_lossy().into_owned());

    let dvi_out = run_with_timeout(dvisvgm_path, &dvi_args, &temp_dir).await?;
    if !dvi_out.success || !svg_file.is_file() {
        return Err(format!(
            "dvisvgm failed: {}",
            dvi_out.combined_output.trim()
        ));
    }

    let svg = fs::read_to_string(&svg_file)
        .await
        .map_err(|e| format!("Failed to read rendered SVG: {e}"))?;
    Ok(svg)
}

struct ProcessOutcome {
    success: bool,
    combined_output: String,
}

async fn run_with_timeout(
    program: &str,
    args: &[String],
    cwd: &Path,
) -> Result<ProcessOutcome, String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch {program}: {e}"))?;

    let output = tokio::time::timeout(TEX_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| format!("{program} timed out after {}s", TEX_TIMEOUT.as_secs()))?
        .map_err(|e| format!("{program} execution failed: {e}"))?;

    let mut combined = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stderr.is_empty() {
        combined.push('\n');
        combined.push_str(&stderr);
    }

    Ok(ProcessOutcome {
        success: output.status.success(),
        combined_output: combined,
    })
}

fn extract_tex_error(output: &str) -> String {
    let lines: Vec<&str> = output.lines().collect();
    if let Some(pos) = lines.iter().position(|l| l.trim_start().starts_with('!')) {
        let end = (pos + 3).min(lines.len());
        return lines[pos..end].join(" ").trim().to_owned();
    }
    let tail: Vec<&str> = lines.iter().rev().take(4).copied().collect();
    let msg = tail.into_iter().rev().collect::<Vec<_>>().join(" ");
    if msg.trim().is_empty() {
        "TeX compilation failed.".to_owned()
    } else {
        msg.trim().to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_key_changes_with_inputs() {
        let a = compute_tex_cache_key("xelatex", "x^2", false, "", "");
        let b = compute_tex_cache_key("xelatex", "x^2", true, "", "");
        let c = compute_tex_cache_key("xelatex", "x^2", false, "\\def\\R{\\mathbb{R}}", "");
        assert_ne!(a, b);
        assert_ne!(a, c);
        assert_eq!(a.len(), 64);
    }

    #[test]
    fn tex_error_extractor_finds_bang_line() {
        let log = "This is XeTeX\n! Undefined control sequence.\nl.7 $\\badmacro$\n";
        let err = extract_tex_error(log);
        assert!(err.contains("Undefined control sequence"));
    }
}
