use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use comrak::nodes::{AstNode, NodeValue};
use comrak::{parse_document, Anchorizer, Arena};
use mdlab_render::{
    build_comrak_options, default_structured_blocks, render_markdown_with_options, RawHtmlPolicy,
    RenderError, RenderOptions, StructuredBlockConfig,
};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::frontmatter::{extract_front_matter_id, validate_front_matter_with_schema};
use crate::lint::{lint_ast, LintRuleConfig};

const SKIPPED_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "venv",
    "__pycache__",
];

/// Severity level for a workspace validation diagnostic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Severity {
    Error,
    Warning,
}

/// Classification of a workspace validation diagnostic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WorkspaceIssueKind {
    FrontMatter,
    DuplicateDocumentId,
    MissingImage,
    BrokenInternalLink,
    QuizValidation,
    QuizAnswerOutOfRange,
    RawHtml,
    ImageCheck,
    AuthoringLint,
}

/// One diagnostic emitted during workspace validation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceIssue {
    pub file: String,
    pub line: Option<usize>,
    pub severity: Severity,
    pub kind: WorkspaceIssueKind,
    pub message: String,
}

/// Aggregated validation result across all Markdown files in a folder.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceValidationReport {
    pub root: String,
    pub files_checked: usize,
    pub error_count: usize,
    pub warning_count: usize,
    pub issues: Vec<WorkspaceIssue>,
}

impl WorkspaceValidationReport {
    pub fn has_errors(&self) -> bool {
        self.error_count > 0
    }
}

/// Default threshold above which local image files trigger a size warning (1 MiB).
pub const DEFAULT_MAX_IMAGE_BYTES: u64 = 1_048_576;

/// Configuration for [`validate_workspace`].
#[derive(Debug, Clone)]
pub struct WorkspaceValidationOptions {
    pub frontmatter_schema_path: Option<PathBuf>,
    pub quiz_schema_path: Option<PathBuf>,
    pub raw_html_policy: RawHtmlPolicy,
    pub require_image_alt_text: bool,
    pub max_image_bytes: u64,
    pub lint_rules: LintRuleConfig,
}

impl Default for WorkspaceValidationOptions {
    fn default() -> Self {
        Self {
            frontmatter_schema_path: None,
            quiz_schema_path: None,
            raw_html_policy: RawHtmlPolicy::Allow,
            require_image_alt_text: true,
            max_image_bytes: DEFAULT_MAX_IMAGE_BYTES,
            lint_rules: LintRuleConfig::default(),
        }
    }
}

#[derive(Debug)]
struct ScannedDoc {
    abs_path: PathBuf,
    rel_path: String,
    source: String,
    doc_id: Option<String>,
    anchors: HashSet<String>,
}

/// Validates every Markdown document in `root` (or a single Markdown file) for:
/// - Front matter schema & `id` / `related` consistency
/// - Unique document IDs across the workspace
/// - Missing local images
/// - Broken internal links and `#heading` anchors
/// - Structured fenced `quiz` blocks and option-range answer checks
pub fn validate_workspace(
    root: &Path,
    options: &WorkspaceValidationOptions,
) -> Result<WorkspaceValidationReport, std::io::Error> {
    if !root.exists() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("path does not exist: {}", root.display()),
        ));
    }

    let (workspace_root, files) = if root.is_file() {
        let base = root.parent().unwrap_or_else(|| Path::new("."));
        (base.to_path_buf(), vec![root.to_path_buf()])
    } else {
        (root.to_path_buf(), collect_markdown_files(root))
    };

    let custom_fm_schema = load_schema_text(
        options.frontmatter_schema_path.as_deref(),
        &workspace_root,
        "schemas/frontmatter.schema.json",
    )?;
    let custom_quiz_schema = load_schema_text(
        options.quiz_schema_path.as_deref(),
        &workspace_root,
        "schemas/quiz.schema.json",
    )?;

    let structured_blocks = match custom_quiz_schema {
        Some(schema_json) => vec![StructuredBlockConfig::new("quiz", schema_json)],
        None => default_structured_blocks(),
    };

    let base_render_options = RenderOptions {
        structured_blocks,
        raw_html_policy: options.raw_html_policy,
        ..RenderOptions::default()
    };
    let comrak_options = build_comrak_options(&base_render_options);

    let mut docs = Vec::with_capacity(files.len());
    for abs_path in files {
        let source = std::fs::read_to_string(&abs_path)?;
        let rel = abs_path.strip_prefix(&workspace_root).unwrap_or(&abs_path);
        let rel_path = normalize_rel_path(rel);
        let doc_id = extract_front_matter_id(&source);

        let arena = Arena::new();
        let root_ast = parse_document(&arena, &source, &comrak_options);
        let anchors = collect_heading_anchors(root_ast);

        docs.push(ScannedDoc {
            abs_path,
            rel_path,
            source,
            doc_id,
            anchors,
        });
    }

    let all_ids: HashSet<String> = docs.iter().filter_map(|d| d.doc_id.clone()).collect();
    let anchors_by_path: HashMap<PathBuf, &HashSet<String>> = docs
        .iter()
        .map(|d| (canonical_or_clean(&d.abs_path), &d.anchors))
        .collect();

    let mut seen_ids: HashMap<String, String> = HashMap::new();
    let mut issues = Vec::new();

    for doc in &docs {
        // 1. Front matter schema & cross-file `related`
        for fm_issue in validate_front_matter_with_schema(
            &doc.source,
            Some(&all_ids),
            custom_fm_schema.as_deref(),
        ) {
            issues.push(WorkspaceIssue {
                file: doc.rel_path.clone(),
                line: None,
                severity: Severity::Error,
                kind: WorkspaceIssueKind::FrontMatter,
                message: fm_issue.to_string(),
            });
        }

        // 2. Unique document IDs
        if let Some(ref id) = doc.doc_id {
            if let Some(first_file) = seen_ids.get(id) {
                issues.push(WorkspaceIssue {
                    file: doc.rel_path.clone(),
                    line: None,
                    severity: Severity::Error,
                    kind: WorkspaceIssueKind::DuplicateDocumentId,
                    message: format!("id: duplicate of {first_file} ({id})"),
                });
            } else {
                seen_ids.insert(id.clone(), doc.rel_path.clone());
            }
        }

        // 3. Structured fenced blocks & raw HTML policy via shared renderer
        let mut doc_render_opts = base_render_options.clone();
        doc_render_opts.source_path = Some(doc.rel_path.clone());
        match render_markdown_with_options(&doc.source, &doc_render_opts) {
            Ok(rendered) => {
                for st_issue in rendered.structured_issues {
                    let kind = if st_issue.message.contains("outside the ") {
                        WorkspaceIssueKind::QuizAnswerOutOfRange
                    } else {
                        WorkspaceIssueKind::QuizValidation
                    };
                    issues.push(WorkspaceIssue {
                        file: doc.rel_path.clone(),
                        line: Some(st_issue.line),
                        severity: Severity::Error,
                        kind,
                        message: format!("{}: {}", st_issue.language, st_issue.message),
                    });
                }
                for warn in rendered.raw_html_warnings {
                    issues.push(WorkspaceIssue {
                        file: doc.rel_path.clone(),
                        line: Some(warn.line),
                        severity: Severity::Warning,
                        kind: WorkspaceIssueKind::RawHtml,
                        message: warn.message,
                    });
                }
            }
            Err(RenderError::RawHtmlRejected { line, snippet, .. }) => {
                issues.push(WorkspaceIssue {
                    file: doc.rel_path.clone(),
                    line: Some(line),
                    severity: Severity::Error,
                    kind: WorkspaceIssueKind::RawHtml,
                    message: format!("raw HTML is not allowed ({snippet})"),
                });
            }
            Err(err) => {
                issues.push(WorkspaceIssue {
                    file: doc.rel_path.clone(),
                    line: None,
                    severity: Severity::Error,
                    kind: WorkspaceIssueKind::QuizValidation,
                    message: err.to_string(),
                });
            }
        }

        // 4. Missing images, image alt text / size checks, & broken internal links
        let arena = Arena::new();
        let ast = parse_document(&arena, &doc.source, &comrak_options);
        check_images_and_links(
            ast,
            doc,
            &workspace_root,
            &anchors_by_path,
            &comrak_options,
            options,
            &mut issues,
        );

        // 5. Authoring lint rules
        issues.extend(lint_ast(
            ast,
            &doc.source,
            &doc.rel_path,
            &options.lint_rules,
        ));
    }

    let error_count = issues
        .iter()
        .filter(|i| i.severity == Severity::Error)
        .count();
    let warning_count = issues
        .iter()
        .filter(|i| i.severity == Severity::Warning)
        .count();

    Ok(WorkspaceValidationReport {
        root: workspace_root.to_string_lossy().into_owned(),
        files_checked: docs.len(),
        error_count,
        warning_count,
        issues,
    })
}

fn load_schema_text(
    explicit: Option<&Path>,
    workspace_root: &Path,
    default_rel: &str,
) -> Result<Option<String>, std::io::Error> {
    if let Some(path) = explicit {
        return std::fs::read_to_string(path).map(Some);
    }
    let candidate = workspace_root.join(default_rel);
    if candidate.is_file() {
        return std::fs::read_to_string(&candidate).map(Some);
    }
    Ok(None)
}

fn is_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown" | "mdx"))
}

fn should_skip_dir_name(name: &str) -> bool {
    SKIPPED_DIRS
        .iter()
        .any(|&skip| skip.eq_ignore_ascii_case(name))
}

fn collect_markdown_files(root: &Path) -> Vec<PathBuf> {
    let mut by_rel: BTreeMap<String, PathBuf> = BTreeMap::new();
    let walker = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                return !should_skip_dir_name(&name);
            }
            true
        });

    for entry in walker.flatten() {
        if entry.file_type().is_file() && is_markdown_file(entry.path()) {
            let rel = entry.path().strip_prefix(root).unwrap_or(entry.path());
            by_rel.insert(normalize_rel_path(rel), entry.path().to_path_buf());
        }
    }

    by_rel.into_values().collect()
}

fn normalize_rel_path(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

fn canonical_or_clean(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn collect_heading_anchors<'a>(root: &'a AstNode<'a>) -> HashSet<String> {
    let mut anchors = HashSet::new();
    let mut anchorizer = Anchorizer::new();

    for node in root.descendants() {
        let data = node.data.borrow();
        if matches!(data.value, NodeValue::Heading(_)) {
            let mut text = String::new();
            collect_plain_text(node, &mut text);
            let clean = text.trim();
            if !clean.is_empty() {
                anchors.insert(anchorizer.anchorize(clean.to_owned()));
            }
        }
    }

    anchors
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

fn check_images_and_links<'a>(
    root_ast: &'a AstNode<'a>,
    doc: &ScannedDoc,
    workspace_root: &Path,
    anchors_by_path: &HashMap<PathBuf, &HashSet<String>>,
    comrak_options: &comrak::Options<'_>,
    options: &WorkspaceValidationOptions,
    issues: &mut Vec<WorkspaceIssue>,
) {
    let file_dir = doc.abs_path.parent().unwrap_or(workspace_root);

    for node in root_ast.descendants() {
        let borrowed = node.data.borrow();
        let line = borrowed.sourcepos.start.line.max(1);
        match borrowed.value {
            NodeValue::Image(ref nl) => {
                let raw_url = nl.url.trim().to_owned();
                drop(borrowed);

                if options.require_image_alt_text {
                    let mut alt = String::new();
                    collect_plain_text(node, &mut alt);
                    if alt.trim().is_empty() {
                        issues.push(WorkspaceIssue {
                            file: doc.rel_path.clone(),
                            line: Some(line),
                            severity: Severity::Error,
                            kind: WorkspaceIssueKind::ImageCheck,
                            message: format!("image is missing alt text ({raw_url})"),
                        });
                    }
                }

                if raw_url.is_empty() || is_external_or_data(&raw_url) {
                    continue;
                }
                let (path_part, _) = split_fragment_and_query(&raw_url);
                if path_part.is_empty() {
                    continue;
                }
                if let Some(resolved) = resolve_local_target(path_part, file_dir, workspace_root) {
                    if !resolved.is_file() {
                        issues.push(WorkspaceIssue {
                            file: doc.rel_path.clone(),
                            line: Some(line),
                            severity: Severity::Error,
                            kind: WorkspaceIssueKind::MissingImage,
                            message: format!("missing image: {raw_url}"),
                        });
                    } else if let Ok(meta) = std::fs::metadata(&resolved) {
                        if meta.len() > options.max_image_bytes {
                            issues.push(WorkspaceIssue {
                                file: doc.rel_path.clone(),
                                line: Some(line),
                                severity: Severity::Warning,
                                kind: WorkspaceIssueKind::ImageCheck,
                                message: format!(
                                    "image '{raw_url}' is large ({} bytes; limit {} bytes)",
                                    meta.len(),
                                    options.max_image_bytes
                                ),
                            });
                        }
                    }
                }
            }
            NodeValue::Link(ref nl) => {
                let raw_url = nl.url.trim();
                if raw_url.is_empty() || is_external_or_data(raw_url) {
                    continue;
                }
                if let Some(fragment) = raw_url.strip_prefix('#') {
                    let anchor = decode_anchor(fragment);
                    if !anchor.is_empty() && !doc.anchors.contains(&anchor) {
                        issues.push(WorkspaceIssue {
                            file: doc.rel_path.clone(),
                            line: Some(line),
                            severity: Severity::Error,
                            kind: WorkspaceIssueKind::BrokenInternalLink,
                            message: format!("broken heading link #{fragment}"),
                        });
                    }
                    continue;
                }

                let (path_part, fragment_opt) = split_fragment_and_query(raw_url);
                if path_part.is_empty() {
                    continue;
                }
                let Some(resolved) = resolve_local_target(path_part, file_dir, workspace_root)
                else {
                    issues.push(WorkspaceIssue {
                        file: doc.rel_path.clone(),
                        line: Some(line),
                        severity: Severity::Error,
                        kind: WorkspaceIssueKind::BrokenInternalLink,
                        message: format!("broken internal link: {raw_url}"),
                    });
                    continue;
                };

                if !resolved.exists() {
                    issues.push(WorkspaceIssue {
                        file: doc.rel_path.clone(),
                        line: Some(line),
                        severity: Severity::Error,
                        kind: WorkspaceIssueKind::BrokenInternalLink,
                        message: format!("broken internal link: target not found ({raw_url})"),
                    });
                    continue;
                }

                if let Some(fragment) = fragment_opt {
                    let anchor = decode_anchor(fragment);
                    if !anchor.is_empty() && resolved.is_file() && is_markdown_file(&resolved) {
                        let key = canonical_or_clean(&resolved);
                        let has_anchor = if let Some(known) = anchors_by_path.get(&key) {
                            known.contains(&anchor)
                        } else if let Ok(target_src) = std::fs::read_to_string(&resolved) {
                            let arena = Arena::new();
                            let target_ast = parse_document(&arena, &target_src, comrak_options);
                            collect_heading_anchors(target_ast).contains(&anchor)
                        } else {
                            false
                        };
                        if !has_anchor {
                            issues.push(WorkspaceIssue {
                                file: doc.rel_path.clone(),
                                line: Some(line),
                                severity: Severity::Error,
                                kind: WorkspaceIssueKind::BrokenInternalLink,
                                message: format!(
                                    "broken internal link: anchor #{fragment} not found in {path_part}"
                                ),
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

fn is_external_or_data(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("//")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:")
        || lower.starts_with("data:")
        || lower.starts_with("javascript:")
}

fn split_fragment_and_query(url: &str) -> (&str, Option<&str>) {
    let (before_frag, frag) = match url.split_once('#') {
        Some((b, f)) => (b, Some(f)),
        None => (url, None),
    };
    let path_only = before_frag.split('?').next().unwrap_or(before_frag);
    (path_only, frag)
}

/// Normalizes a local image or internal link target path against `file_dir`
/// (or `workspace_root` for `/...` root-relative paths), collapsing `.` and `..`.
pub fn resolve_local_target(
    raw_path: &str,
    file_dir: &Path,
    workspace_root: &Path,
) -> Option<PathBuf> {
    let decoded = percent_decode(raw_path);
    if decoded.is_empty() {
        return None;
    }
    let raw = if let Some(root_rel) = decoded.strip_prefix('/') {
        workspace_root.join(root_rel)
    } else {
        let p = PathBuf::from(&decoded);
        if p.is_absolute() {
            p
        } else {
            file_dir.join(p)
        }
    };
    Some(normalize_path_lexical(&raw))
}

fn normalize_path_lexical(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut stack: Vec<Component<'_>> = Vec::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => match stack.last() {
                Some(Component::Normal(_)) => {
                    stack.pop();
                }
                Some(Component::RootDir | Component::Prefix(_)) => {}
                _ => stack.push(comp),
            },
            _ => stack.push(comp),
        }
    }
    stack.iter().collect()
}

/// Runs standalone image checks (alt text, relative path resolution, and file size warnings)
/// on a single Markdown document.
pub fn check_document_images(
    source: &str,
    file_path: Option<&Path>,
    workspace_root: Option<&Path>,
    max_image_bytes: u64,
) -> Vec<WorkspaceIssue> {
    let comrak_options = build_comrak_options(&RenderOptions::default());
    let arena = Arena::new();
    let ast = parse_document(&arena, source, &comrak_options);

    let default_root = PathBuf::from(".");
    let root = workspace_root
        .or_else(|| file_path.and_then(Path::parent))
        .unwrap_or(&default_root);
    let file_dir = file_path.and_then(Path::parent).unwrap_or(root);
    let file_label = file_path
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| "(unsaved)".to_owned());

    let mut issues = Vec::new();
    for node in ast.descendants() {
        let borrowed = node.data.borrow();
        let line = borrowed.sourcepos.start.line.max(1);
        let NodeValue::Image(ref nl) = borrowed.value else {
            continue;
        };
        let raw_url = nl.url.trim().to_owned();
        drop(borrowed);

        let mut alt = String::new();
        collect_plain_text(node, &mut alt);
        if alt.trim().is_empty() {
            issues.push(WorkspaceIssue {
                file: file_label.clone(),
                line: Some(line),
                severity: Severity::Error,
                kind: WorkspaceIssueKind::ImageCheck,
                message: format!("image is missing alt text ({raw_url})"),
            });
        }

        if raw_url.is_empty() || is_external_or_data(&raw_url) {
            continue;
        }
        let (path_part, _) = split_fragment_and_query(&raw_url);
        if path_part.is_empty() {
            continue;
        }
        if file_path.is_none() && workspace_root.is_none() {
            continue;
        }
        if let Some(resolved) = resolve_local_target(path_part, file_dir, root) {
            if !resolved.is_file() {
                issues.push(WorkspaceIssue {
                    file: file_label.clone(),
                    line: Some(line),
                    severity: Severity::Error,
                    kind: WorkspaceIssueKind::MissingImage,
                    message: format!("missing image: {raw_url}"),
                });
            } else if let Ok(meta) = std::fs::metadata(&resolved) {
                if meta.len() > max_image_bytes {
                    issues.push(WorkspaceIssue {
                        file: file_label.clone(),
                        line: Some(line),
                        severity: Severity::Warning,
                        kind: WorkspaceIssueKind::ImageCheck,
                        message: format!(
                            "image '{raw_url}' is large ({} bytes; limit {} bytes)",
                            meta.len(),
                            max_image_bytes
                        ),
                    });
                }
            }
        }
    }

    issues
}

fn decode_anchor(raw: &str) -> String {
    percent_decode(raw)
        .trim_start_matches("user-content-")
        .to_ascii_lowercase()
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_workspace(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("mdlab_ws_{name}_{}_{}", std::process::id(), nanos));
        std::fs::create_dir_all(&dir).expect("create temp workspace");
        dir
    }

    fn valid_doc(id: &str, topic: &str, body: &str) -> String {
        format!(
            "---\nid: mathematics.{topic}.{id}\ntitle: Sample {id}\nsubject: mathematics\ntopic: {topic}\nresource_type: notes\nstatus: published\nlanguage: en\ndescription: Valid test document for workspace checks.\n---\n\n{body}\n"
        )
    }

    #[test]
    fn validates_repo_samples_content_cleanly_and_flags_all_invalid_samples() {
        let repo_root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("..");
        let content_dir = repo_root.join("samples").join("content");
        let invalid_dir = repo_root.join("samples").join("invalid");

        if content_dir.is_dir() {
            let report = validate_workspace(&content_dir, &WorkspaceValidationOptions::default())
                .expect("validate samples/content");
            assert_eq!(
                report.error_count, 0,
                "unexpected errors: {:?}",
                report.issues
            );
            assert!(report.files_checked >= 2);
        }

        if invalid_dir.is_dir() {
            let report = validate_workspace(&invalid_dir, &WorkspaceValidationOptions::default())
                .expect("validate samples/invalid");
            assert!(report.has_errors());
            let files_with_errors: HashSet<String> = report
                .issues
                .iter()
                .filter(|i| i.severity == Severity::Error)
                .map(|i| i.file.clone())
                .collect();
            assert!(files_with_errors.contains("bad-status.md"));
            assert!(files_with_errors.contains("duplicate-id-b.md"));
            assert!(files_with_errors.contains("id-subject-mismatch.md"));
            assert!(files_with_errors.contains("missing-id.md"));
            assert!(files_with_errors.contains("quiz-answer-out-of-range.md"));
            assert!(files_with_errors.contains("related-missing-target.md"));
            assert!(files_with_errors.contains("unknown-field.md"));
        }
    }

    #[test]
    fn detects_duplicate_ids_missing_images_broken_links_and_quiz_range_errors() {
        let root = temp_workspace("checks");
        std::fs::create_dir_all(root.join("assets")).expect("assets dir");
        std::fs::write(root.join("assets/ok.png"), b"PNG").expect("ok image");

        std::fs::write(
            root.join("a.md"),
            valid_doc(
                "doc-a",
                "calculus",
                "# Overview\n\n![Valid](assets/ok.png)\n\n![Missing](assets/missing.png)\n\n[Bad file](nope.md)\n[Bad heading](#no-such-heading)\n[Good heading](#overview)\n[Good other](b.md#target-section)\n",
            ),
        )
        .expect("write a.md");

        std::fs::write(
            root.join("b.md"),
            valid_doc(
                "doc-a",
                "calculus",
                "# Target Section\n\n```quiz\nid: q1\ntype: multiple-select\nquestion: Choose two\noptions:\n  - A\n  - B\nanswer: [1, 4]\n```\n",
            ),
        )
        .expect("write b.md");

        let report = validate_workspace(&root, &WorkspaceValidationOptions::default())
            .expect("validate temp workspace");
        assert!(report.has_errors());
        assert!(report
            .issues
            .iter()
            .any(|i| i.kind == WorkspaceIssueKind::DuplicateDocumentId));
        assert!(report.issues.iter().any(
            |i| i.kind == WorkspaceIssueKind::MissingImage && i.message.contains("missing.png")
        ));
        assert!(report
            .issues
            .iter()
            .any(|i| i.kind == WorkspaceIssueKind::BrokenInternalLink
                && i.message.contains("nope.md")));
        assert!(report
            .issues
            .iter()
            .any(|i| i.kind == WorkspaceIssueKind::BrokenInternalLink
                && i.message.contains("#no-such-heading")));
        assert!(!report
            .issues
            .iter()
            .any(|i| i.message.contains("#overview") || i.message.contains("#target-section")));
        assert!(report
            .issues
            .iter()
            .any(|i| i.kind == WorkspaceIssueKind::QuizAnswerOutOfRange));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn image_checks_require_alt_text_resolve_relative_paths_and_warn_on_large_files() {
        let root = temp_workspace("image_checks");
        std::fs::create_dir_all(root.join("assets")).expect("assets dir");
        std::fs::create_dir_all(root.join("notes/sub")).expect("notes/sub dir");

        std::fs::write(root.join("assets/small.png"), vec![1u8; 32]).expect("small img");
        std::fs::write(root.join("assets/large.png"), vec![2u8; 4096]).expect("large img");

        // 1. Missing alt text
        let md_no_alt = valid_doc("no-alt", "calculus", "![](../../assets/small.png)\n");
        let file_path = root.join("notes/sub/doc.md");
        std::fs::write(&file_path, &md_no_alt).expect("write doc");

        let alt_issues = check_document_images(&md_no_alt, Some(&file_path), Some(&root), 1024);
        assert!(alt_issues
            .iter()
            .any(|i| i.kind == WorkspaceIssueKind::ImageCheck
                && i.message.contains("missing alt text")));

        // 2. Relative path resolution (both `../../assets/small.png` and `/assets/small.png`)
        let md_rel = valid_doc(
            "rel-paths",
            "calculus",
            "![Small](../../assets/small.png)\n\n![Root]( /assets/small.png )\n",
        );
        let rel_issues = check_document_images(&md_rel, Some(&file_path), Some(&root), 1024);
        assert!(rel_issues.is_empty(), "unexpected issues: {rel_issues:?}");

        let resolved =
            resolve_local_target("../../assets/small.png", &root.join("notes/sub"), &root)
                .expect("resolve relative");
        assert_eq!(
            resolved,
            normalize_path_lexical(&root.join("assets/small.png"))
        );

        // 3. Large file warning
        let md_large = valid_doc(
            "large-img",
            "calculus",
            "![Large diagram](../../assets/large.png)\n",
        );
        let large_issues = check_document_images(&md_large, Some(&file_path), Some(&root), 1024);
        assert_eq!(large_issues.len(), 1);
        assert_eq!(large_issues[0].severity, Severity::Warning);
        assert_eq!(large_issues[0].kind, WorkspaceIssueKind::ImageCheck);
        assert!(large_issues[0].message.contains("large"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn workspace_validation_runs_switchable_authoring_lint_rules() {
        let root = temp_workspace("authoring_lint");
        let md = "\
---
id: lint-doc
title: Lint Test
type: concept
domain: mathematics
topic: calculus
level: introductory
status: draft
---

# Body Heading

#### Skipped Deep Heading

> [!SOLUTION]
> Answer without question
";
        std::fs::write(root.join("lint.md"), md).expect("write lint doc");

        let report_on = validate_workspace(&root, &WorkspaceValidationOptions::default())
            .expect("validate with lint on");
        let lint_msgs: Vec<&str> = report_on
            .issues
            .iter()
            .filter(|i| i.kind == WorkspaceIssueKind::AuthoringLint)
            .map(|i| i.message.as_str())
            .collect();
        assert_eq!(
            lint_msgs.len(),
            4,
            "expected 4 lint warnings, got {lint_msgs:?}"
        );

        let opts_off = WorkspaceValidationOptions {
            lint_rules: LintRuleConfig::all_disabled(),
            ..Default::default()
        };
        let report_off = validate_workspace(&root, &opts_off).expect("validate with lint off");
        assert!(report_off
            .issues
            .iter()
            .all(|i| i.kind != WorkspaceIssueKind::AuthoringLint));

        let _ = std::fs::remove_dir_all(&root);
    }
}
