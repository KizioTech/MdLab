use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use serde::Serialize;

use crate::tex::detect::detect_tex_installation;

const PANDOC_TIMEOUT: Duration = Duration::from_secs(30);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocInfo {
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub pdf_engine: Option<String>,
    pub pdf_engine_path: Option<String>,
}

/// Detects `pandoc` and a compatible PDF engine (`xelatex`, `pdflatex`, `weasyprint`, `wkhtmltopdf`).
pub fn detect_pandoc() -> PandocInfo {
    let dirs = collect_candidate_dirs();
    let pandoc_path = find_executable("pandoc", &dirs);
    let version = pandoc_path.as_deref().and_then(probe_pandoc_version);

    let tex = detect_tex_installation();
    let (pdf_engine, pdf_engine_path) = if let Some(ref xe) = tex.xelatex {
        (Some("xelatex".to_owned()), Some(xe.path.clone()))
    } else if let Some(ref pdf) = tex.pdflatex {
        (Some("pdflatex".to_owned()), Some(pdf.path.clone()))
    } else if let Some(wp) = find_executable("weasyprint", &dirs) {
        (
            Some("weasyprint".to_owned()),
            Some(wp.to_string_lossy().into_owned()),
        )
    } else if let Some(wk) = find_executable("wkhtmltopdf", &dirs) {
        (
            Some("wkhtmltopdf".to_owned()),
            Some(wk.to_string_lossy().into_owned()),
        )
    } else {
        (None, None)
    };

    PandocInfo {
        available: pandoc_path.is_some(),
        path: pandoc_path.map(|p| p.to_string_lossy().into_owned()),
        version,
        pdf_engine,
        pdf_engine_path,
    }
}

/// Executes `pandoc` to convert a Markdown file to DOCX or PDF.
pub async fn run_pandoc_export(
    pandoc: &PandocInfo,
    input_path: &Path,
    output_path: &Path,
    format: &str,
    resource_dir: Option<&Path>,
) -> Result<(), String> {
    let Some(ref pandoc_bin) = pandoc.path else {
        return Err("pandoc is not installed on this machine.".to_owned());
    };

    if format == "pdf" && pandoc.pdf_engine.is_none() {
        return Err(
            "No PDF engine (xelatex, pdflatex, weasyprint, or wkhtmltopdf) detected for pandoc PDF export."
                .to_owned(),
        );
    }

    let mut args = vec![
        input_path.to_string_lossy().into_owned(),
        "-f".to_owned(),
        "markdown+tex_math_dollars+tex_math_single_backslash".to_owned(),
        "-o".to_owned(),
        output_path.to_string_lossy().into_owned(),
        "--standalone".to_owned(),
    ];

    if let Some(res_dir) = resource_dir {
        args.push("--resource-path".to_owned());
        args.push(res_dir.to_string_lossy().into_owned());
    }

    if format == "pdf" {
        if let Some(ref engine_path) = pandoc.pdf_engine_path {
            args.push(format!("--pdf-engine={engine_path}"));
        } else if let Some(ref engine) = pandoc.pdf_engine {
            args.push(format!("--pdf-engine={engine}"));
        }
    }

    let mut cmd = tokio::process::Command::new(pandoc_bin);
    cmd.args(&args)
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
        .map_err(|e| format!("Failed to start pandoc: {e}"))?;

    let output = tokio::time::timeout(PANDOC_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| "pandoc timed out after 30s".to_owned())?
        .map_err(|e| format!("pandoc execution failed: {e}"))?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let msg = stderr.trim();
        Err(if msg.is_empty() {
            "pandoc exited with a non-zero status.".to_owned()
        } else {
            msg.to_owned()
        })
    }
}

fn find_executable(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let exe_name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };

    for dir in dirs {
        let candidate = dir.join(&exe_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn probe_pandoc_version(path: &Path) -> Option<String> {
    let mut cmd = Command::new(path);
    cmd.arg("--version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().next().map(|l| l.trim().to_owned())
}

fn collect_candidate_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut seen = HashSet::new();

    let mut push = |p: PathBuf| {
        if p.is_dir() && seen.insert(p.clone()) {
            dirs.push(p);
        }
    };

    if let Some(path_var) = std::env::var_os("PATH") {
        for d in std::env::split_paths(&path_var) {
            push(d);
        }
    }

    #[cfg(windows)]
    {
        push(PathBuf::from(r"C:\Program Files\Pandoc"));
        push(PathBuf::from(r"C:\Program Files (x86)\Pandoc"));
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            push(PathBuf::from(local).join("Pandoc"));
        }
    }

    #[cfg(target_os = "macos")]
    {
        push(PathBuf::from("/opt/homebrew/bin"));
        push(PathBuf::from("/usr/local/bin"));
    }

    #[cfg(target_os = "linux")]
    {
        push(PathBuf::from("/usr/bin"));
        push(PathBuf::from("/usr/local/bin"));
    }

    dirs
}
