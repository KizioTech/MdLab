pub mod html;
pub mod markdown_ops;
pub mod pandoc;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::error::AppError;
use crate::export::html::{build_standalone_html, inline_local_images};
use crate::export::markdown_ops::{
    merge_markdown_files, split_markdown_by_heading, strip_yaml_front_matter, SplitSection,
};
use crate::export::pandoc::{detect_pandoc, run_pandoc_export, PandocInfo};
use crate::fs::write_file_atomic;
use crate::render::render_markdown;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSingleRequest {
    pub title: String,
    pub markdown: String,
    pub rendered_body_html: Option<String>,
    pub source_path: Option<String>,
    pub output_path: String,
    pub format: String,
    pub extra_css: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchExportRequest {
    pub files: Vec<String>,
    pub base_root: Option<String>,
    pub output_dir: String,
    pub format: String,
    pub extra_css: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportItemOutcome {
    pub source: String,
    pub output: Option<String>,
    pub status: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub total: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub skipped: usize,
    pub pandoc_used: bool,
    pub items: Vec<ExportItemOutcome>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgressEvent {
    pub current: usize,
    pub total: usize,
    pub file_name: String,
}

/// Exports a single document to `html`, `stripped_md`, `docx`, or `pdf`.
pub async fn export_single_document(
    req: ExportSingleRequest,
    pandoc: &PandocInfo,
) -> Result<ExportItemOutcome, AppError> {
    let source_label = req.source_path.clone().unwrap_or_else(|| req.title.clone());
    let output_path = PathBuf::from(&req.output_path);

    match req.format.as_str() {
        "html" => {
            let body_html = match req.rendered_body_html {
                Some(h) if !h.trim().is_empty() => h,
                _ => render_markdown(&req.markdown)?.html,
            };
            let base_dir = req
                .source_path
                .as_deref()
                .and_then(|path| Path::new(path).parent());
            let body_html = inline_local_images(&body_html, base_dir);
            let html = build_standalone_html(&req.title, &body_html, req.extra_css.as_deref());
            write_file_atomic(&req.output_path, &html).await?;
            Ok(ExportItemOutcome {
                source: source_label,
                output: Some(req.output_path),
                status: "succeeded".to_owned(),
                message: "Exported standalone HTML.".to_owned(),
            })
        }
        "stripped_md" => {
            let stripped = strip_yaml_front_matter(&req.markdown);
            write_file_atomic(&req.output_path, &stripped).await?;
            Ok(ExportItemOutcome {
                source: source_label,
                output: Some(req.output_path),
                status: "succeeded".to_owned(),
                message: "Exported Markdown with front matter stripped.".to_owned(),
            })
        }
        "docx" | "pdf" => {
            if !pandoc.available {
                return Ok(ExportItemOutcome {
                    source: source_label,
                    output: None,
                    status: "skipped".to_owned(),
                    message: format!(
                        "{} export skipped: pandoc is not installed.",
                        req.format.to_uppercase()
                    ),
                });
            }

            if let Some(parent) = output_path.parent() {
                if !parent.as_os_str().is_empty() {
                    tokio::fs::create_dir_all(parent).await?;
                }
            }

            let temp_md = std::env::temp_dir().join(format!(
                "mdlab_export_{}_{}.md",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0)
            ));
            tokio::fs::write(&temp_md, req.markdown.as_bytes()).await?;
            let res_dir = req
                .source_path
                .as_deref()
                .and_then(|p| Path::new(p).parent());
            let run_res =
                run_pandoc_export(pandoc, &temp_md, &output_path, &req.format, res_dir).await;
            let _ = tokio::fs::remove_file(&temp_md).await;

            match run_res {
                Ok(()) => Ok(ExportItemOutcome {
                    source: source_label,
                    output: Some(req.output_path),
                    status: "succeeded".to_owned(),
                    message: format!("Exported via pandoc ({}).", req.format.to_uppercase()),
                }),
                Err(err) => Ok(ExportItemOutcome {
                    source: source_label,
                    output: None,
                    status: if err.contains("No PDF engine") {
                        "skipped".to_owned()
                    } else {
                        "failed".to_owned()
                    },
                    message: err,
                }),
            }
        }
        other => Err(AppError::InvalidPath(format!(
            "Unsupported export format: {other}"
        ))),
    }
}

/// Batch-exports selected files into `output_dir`, preserving relative folder structure.
pub async fn run_batch_export(
    app: &AppHandle,
    req: BatchExportRequest,
) -> Result<ExportSummary, AppError> {
    let pandoc = detect_pandoc();
    let total = req.files.len();
    let mut items = Vec::with_capacity(total);
    let mut succeeded = 0usize;
    let mut failed = 0usize;
    let mut skipped = 0usize;

    let out_ext = match req.format.as_str() {
        "html" => "html",
        "pdf" => "pdf",
        "docx" => "docx",
        "stripped_md" => "md",
        other => {
            return Err(AppError::InvalidPath(format!(
                "Unsupported batch format: {other}"
            )))
        }
    };

    for (idx, file_path) in req.files.iter().enumerate() {
        let src_path = Path::new(file_path);
        let file_name = src_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("document.md")
            .to_owned();

        let _ = app.emit(
            "export:progress",
            ExportProgressEvent {
                current: idx + 1,
                total,
                file_name: file_name.clone(),
            },
        );

        let dest_path = compute_output_path(
            src_path,
            req.base_root.as_deref().map(Path::new),
            Path::new(&req.output_dir),
            out_ext,
        );

        let outcome = match tokio::fs::read_to_string(src_path).await {
            Ok(markdown) => {
                let title = src_path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Document")
                    .to_owned();
                let single = ExportSingleRequest {
                    title,
                    markdown,
                    rendered_body_html: None,
                    source_path: Some(file_path.clone()),
                    output_path: dest_path.to_string_lossy().into_owned(),
                    format: req.format.clone(),
                    extra_css: req.extra_css.clone(),
                };
                match export_single_document(single, &pandoc).await {
                    Ok(o) => o,
                    Err(err) => ExportItemOutcome {
                        source: file_path.clone(),
                        output: None,
                        status: "failed".to_owned(),
                        message: err.to_string(),
                    },
                }
            }
            Err(err) => ExportItemOutcome {
                source: file_path.clone(),
                output: None,
                status: "failed".to_owned(),
                message: format!("Read error: {err}"),
            },
        };

        match outcome.status.as_str() {
            "succeeded" => succeeded += 1,
            "skipped" => skipped += 1,
            _ => failed += 1,
        }
        items.push(outcome);
    }

    Ok(ExportSummary {
        total,
        succeeded,
        failed,
        skipped,
        pandoc_used: pandoc.available && (req.format == "docx" || req.format == "pdf"),
        items,
    })
}

/// Merges selected Markdown files into a single Markdown file at `output_path`.
pub async fn export_merged_markdown(
    files: Vec<String>,
    output_path: String,
    title: String,
    include_toc: bool,
) -> Result<ExportItemOutcome, AppError> {
    let files_clone = files.clone();
    let merged = tokio::task::spawn_blocking(move || {
        merge_markdown_files(&files_clone, &title, include_toc)
    })
    .await
    .map_err(|err| AppError::TaskJoin(err.to_string()))??;

    write_file_atomic(&output_path, &merged).await?;
    Ok(ExportItemOutcome {
        source: format!("{} file(s)", files.len()),
        output: Some(output_path),
        status: "succeeded".to_owned(),
        message: format!("Merged {} file(s) successfully.", files.len()),
    })
}

/// Splits a Markdown document at each H1 or H2 heading and writes numbered files into `output_dir`.
pub async fn split_and_write_markdown(
    source: String,
    split_level: u8,
    output_dir: String,
) -> Result<Vec<SplitSection>, AppError> {
    let sections =
        tokio::task::spawn_blocking(move || split_markdown_by_heading(&source, split_level))
            .await
            .map_err(|err| AppError::TaskJoin(err.to_string()))?;

    let out_dir = PathBuf::from(&output_dir);
    tokio::fs::create_dir_all(&out_dir).await?;

    for sec in &sections {
        let target = out_dir.join(&sec.file_name);
        write_file_atomic(&target.to_string_lossy(), &sec.content).await?;
    }

    Ok(sections)
}

fn compute_output_path(
    source_path: &Path,
    base_root: Option<&Path>,
    output_dir: &Path,
    new_ext: &str,
) -> PathBuf {
    let rel = base_root
        .and_then(|root| source_path.strip_prefix(root).ok())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| {
            PathBuf::from(
                source_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("document.md"),
            )
        });
    output_dir.join(rel).with_extension(new_ext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_relative_folder_structure_for_batch_output() {
        let src = Path::new("/proj/docs/guides/intro.md");
        let root = Path::new("/proj");
        let out = Path::new("/out");
        let dest = compute_output_path(src, Some(root), out, "html");
        assert_eq!(dest, PathBuf::from("/out/docs/guides/intro.html"));
    }
}
