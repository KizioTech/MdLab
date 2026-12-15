use std::collections::HashSet;
use std::fmt;
use std::path::{Path, PathBuf};

use mdlab_render::{render_markdown_with_options, RenderOptions};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use walkdir::WalkDir;

use crate::frontmatter::{extract_front_matter_id, validate_front_matter_with_schema};

const BUNDLED_FRONTMATTER_SCHEMA: &str =
    include_str!("../../../../schemas/frontmatter.schema.json");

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

/// Template metadata for one document type defined by the project's schema.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentTemplateInfo {
    pub resource_type: String,
    pub label: String,
    pub default_description_prefix: String,
    pub default_body: String,
}

/// Request to scaffold a new structured Markdown document from a template.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScaffoldDocumentRequest {
    pub resource_type: String,
    pub title: String,
    pub subject: String,
    pub topic: String,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub language: Option<String>,
}

/// Result of scaffolding a schema-valid document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScaffoldedDocument {
    pub id: String,
    pub slug: String,
    pub suggested_relative_path: String,
    pub content: String,
}

#[derive(Debug)]
pub enum TemplateError {
    DuplicateId(String),
    UnknownResourceType(String),
    ValidationFailed(Vec<String>),
    Io(std::io::Error),
}

impl fmt::Display for TemplateError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::DuplicateId(id) => write!(f, "document ID '{id}' is already used in the project"),
            Self::UnknownResourceType(rt) => write!(f, "unknown resource_type '{rt}'"),
            Self::ValidationFailed(msgs) => write!(
                f,
                "scaffolded document failed schema validation: {}",
                msgs.join("; ")
            ),
            Self::Io(err) => write!(f, "I/O error: {err}"),
        }
    }
}

impl std::error::Error for TemplateError {}

impl From<std::io::Error> for TemplateError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err)
    }
}

/// Converts arbitrary text into a lowercase URL-safe slug matching `^[a-z0-9]+(-[a-z0-9]+)*$`.
pub fn slugify(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_dash = true;

    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }

    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "untitled".to_owned()
    } else {
        trimmed.to_owned()
    }
}

/// Resolves the project's front matter schema text (`schemas/frontmatter.schema.json` or bundled).
pub fn resolve_frontmatter_schema_text(
    project_root: Option<&Path>,
) -> Result<Option<String>, std::io::Error> {
    let Some(root) = project_root else {
        return Ok(None);
    };
    for manifest_name in ["mdlab.json", ".mdlab.json"] {
        let manifest_path = root.join(manifest_name);
        if manifest_path.is_file() {
            if let Ok(raw) = std::fs::read_to_string(&manifest_path) {
                if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                    if let Some(rel) = val.get("frontmatterSchema").and_then(Value::as_str) {
                        let p = Path::new(rel);
                        let resolved = if p.is_absolute() {
                            p.to_path_buf()
                        } else {
                            root.join(p)
                        };
                        if resolved.is_file() {
                            return std::fs::read_to_string(resolved).map(Some);
                        }
                    }
                }
            }
        }
    }
    let default_path = root.join("schemas/frontmatter.schema.json");
    if default_path.is_file() {
        return std::fs::read_to_string(default_path).map(Some);
    }
    Ok(None)
}

/// Returns one template definition per `resource_type` enum value defined in the
/// project's front matter schema (or the bundled schema if none is supplied).
pub fn list_document_templates(project_root: Option<&Path>) -> Vec<DocumentTemplateInfo> {
    let schema_text = resolve_frontmatter_schema_text(project_root)
        .ok()
        .flatten()
        .unwrap_or_else(|| BUNDLED_FRONTMATTER_SCHEMA.to_owned());

    let types = extract_resource_types(&schema_text);
    types.into_iter().map(template_for_type).collect()
}

/// Collects all front matter document IDs currently used inside `project_root`.
pub fn collect_existing_document_ids(project_root: &Path) -> HashSet<String> {
    let mut ids = HashSet::new();
    if !project_root.is_dir() {
        return ids;
    }

    let walker = WalkDir::new(project_root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                return !SKIPPED_DIRS
                    .iter()
                    .any(|&skip| skip.eq_ignore_ascii_case(&name));
            }
            true
        });

    for entry in walker.flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let is_md = entry
            .path()
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| {
                matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown" | "mdx")
            });
        if !is_md {
            continue;
        }
        if let Ok(source) = std::fs::read_to_string(entry.path()) {
            if let Some(id) = extract_front_matter_id(&source) {
                ids.insert(id);
            }
        }
    }

    ids
}

/// Scaffolds a new Markdown document from a project template, generates a URL-safe slug,
/// verifies the document ID is unused, and validates the output against the schema.
pub fn scaffold_document(
    req: &ScaffoldDocumentRequest,
    project_root: Option<&Path>,
) -> Result<ScaffoldedDocument, TemplateError> {
    let templates = list_document_templates(project_root);
    let template = templates
        .iter()
        .find(|t| t.resource_type == req.resource_type)
        .ok_or_else(|| TemplateError::UnknownResourceType(req.resource_type.clone()))?;

    let subject_slug = slugify(&req.subject);
    let topic_slug = slugify(&req.topic);
    let title_clean = {
        let trimmed = req.title.trim();
        if trimmed.chars().count() >= 3 {
            trimmed.to_owned()
        } else {
            format!("{} {}", template.label, "Document")
        }
    };
    let doc_slug = match req.slug.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => slugify(custom),
        None => slugify(&title_clean),
    };
    let id = format!("{subject_slug}.{topic_slug}.{doc_slug}");

    let existing_ids = match project_root {
        Some(root) => collect_existing_document_ids(root),
        None => HashSet::new(),
    };
    if existing_ids.contains(&id) {
        return Err(TemplateError::DuplicateId(id));
    }

    let description = req
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| s.chars().count() >= 10)
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| {
            let candidate = format!(
                "{} for {}.",
                template.default_description_prefix, title_clean
            );
            if candidate.chars().count() >= 10 {
                candidate
            } else {
                "Structured study resource document.".to_owned()
            }
        });

    let language = req
        .language
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("en")
        .to_owned();

    #[derive(Serialize)]
    struct ScaffoldFrontMatter {
        id: String,
        title: String,
        subject: String,
        topic: String,
        resource_type: String,
        status: String,
        language: String,
        description: String,
    }

    let fm = ScaffoldFrontMatter {
        id: id.clone(),
        title: title_clean.clone(),
        subject: subject_slug.clone(),
        topic: topic_slug.clone(),
        resource_type: template.resource_type.clone(),
        status: "draft".to_owned(),
        language,
        description,
    };

    let yaml = yaml_serde::to_string(&fm).map_err(|e| {
        TemplateError::ValidationFailed(vec![format!("YAML serialization failed: {e}")])
    })?;
    let yaml_clean = yaml.trim_start_matches("---\n").trim_end();

    let body = template
        .default_body
        .replace("{{TITLE}}", &title_clean)
        .replace("{{SLUG}}", &doc_slug);

    let content = format!("---\n{yaml_clean}\n---\n\n{body}\n");

    let custom_schema = resolve_frontmatter_schema_text(project_root)?;
    let fm_issues =
        validate_front_matter_with_schema(&content, Some(&existing_ids), custom_schema.as_deref());
    if !fm_issues.is_empty() {
        return Err(TemplateError::ValidationFailed(
            fm_issues.into_iter().map(|i| i.to_string()).collect(),
        ));
    }

    if let Ok(rendered) = render_markdown_with_options(&content, &RenderOptions::default()) {
        if !rendered.structured_issues.is_empty() {
            return Err(TemplateError::ValidationFailed(
                rendered
                    .structured_issues
                    .into_iter()
                    .map(|i| format!("{}: {}", i.language, i.message))
                    .collect(),
            ));
        }
    }

    let ext = if template.resource_type == "quiz" {
        "quiz.md"
    } else {
        "md"
    };
    let suggested_relative_path = format!("{subject_slug}/{topic_slug}/{doc_slug}.{ext}");

    Ok(ScaffoldedDocument {
        id,
        slug: doc_slug,
        suggested_relative_path,
        content,
    })
}

fn extract_resource_types(schema_json: &str) -> Vec<String> {
    let fallback = vec![
        "notes",
        "worked_examples",
        "tutorial",
        "quiz",
        "past_paper",
        "reference",
        "video",
        "download",
    ];
    let Ok(val) = serde_json::from_str::<Value>(schema_json) else {
        return fallback.into_iter().map(ToOwned::to_owned).collect();
    };
    let arr = val
        .get("properties")
        .and_then(|p| p.get("resource_type"))
        .and_then(|rt| rt.get("enum"))
        .and_then(Value::as_array);
    match arr {
        Some(items) => {
            let parsed: Vec<String> = items
                .iter()
                .filter_map(Value::as_str)
                .map(ToOwned::to_owned)
                .collect();
            if parsed.is_empty() {
                fallback.into_iter().map(ToOwned::to_owned).collect()
            } else {
                parsed
            }
        }
        None => fallback.into_iter().map(ToOwned::to_owned).collect(),
    }
}

fn template_for_type(resource_type: String) -> DocumentTemplateInfo {
    let label = human_label(&resource_type);
    let (prefix, body) = match resource_type.as_str() {
        "notes" => (
            "Study notes",
            "## Key concepts\n\n> [!DEFINITION] Key term\n> Write the formal definition here.\n\n> [!EXAMPLE]\n> Add an illustrative example here.\n",
        ),
        "worked_examples" => (
            "Worked examples",
            "## Worked Examples\n\n> [!QUESTION] Example 1\n> State the problem here.\n\n> [!SOLUTION]\n> Show the step-by-step solution here.\n",
        ),
        "tutorial" => (
            "Step-by-step tutorial",
            "## Objectives\n\n- Understand the core workflow.\n\n## Step 1\n\nWrite instructions here.\n",
        ),
        "quiz" => (
            "Practice quiz",
            "```quiz\nid: {{SLUG}}-q1\ntype: single-choice\nquestion: |\n  Replace with your question (supports $\\LaTeX$).\noptions:\n  - Option A\n  - Option B\nanswer: 1\nexplanation: |\n  Explain why Option A is correct.\n```\n",
        ),
        "past_paper" => (
            "Past paper questions",
            "## Question 1\n\n> [!QUESTION]\n> State the examination question here.\n\n> [!SOLUTION]\n> Provide the marking scheme solution here.\n",
        ),
        "reference" => (
            "Quick reference",
            "## Summary Table\n\n| Item | Description |\n| :--- | :--- |\n| Entry | Details |\n",
        ),
        "video" => (
            "Video lesson companion",
            "## Summary\n\nSummarise the video lesson and key timestamps here.\n",
        ),
        "download" => (
            "Downloadable resource",
            "## Resource Overview\n\nDescribe what this downloadable packet includes.\n",
        ),
        _ => (
            "Structured resource",
            "## Overview\n\nAdd content for {{TITLE}} here.\n",
        ),
    };

    DocumentTemplateInfo {
        resource_type,
        label,
        default_description_prefix: prefix.to_owned(),
        default_body: body.to_owned(),
    }
}

fn human_label(snake: &str) -> String {
    snake
        .split('_')
        .filter(|s| !s.is_empty())
        .map(|word| {
            let mut chars = word.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn normalize_rel_path_str(path: &Path) -> PathBuf {
    path.to_path_buf()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("mdlab_tpl_{name}_{}_{}", std::process::id(), nanos));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn generates_url_safe_slugs() {
        assert_eq!(
            slugify("Chain Rule & Derivatives!"),
            "chain-rule-derivatives"
        );
        assert_eq!(slugify("  ---Hello   World 2--- "), "hello-world-2");
        assert_eq!(slugify("$$$"), "untitled");
    }

    #[test]
    fn lists_one_template_per_project_schema_document_type() {
        let dir = temp_dir("schema_types");
        std::fs::create_dir_all(dir.join("schemas")).expect("schemas dir");
        std::fs::write(
            dir.join("schemas/frontmatter.schema.json"),
            r#"{
              "$schema": "https://json-schema.org/draft/2020-12/schema",
              "type": "object",
              "additionalProperties": false,
              "required": ["id","title","subject","topic","resource_type","status","language","description"],
              "properties": {
                "id": {"type":"string"},
                "title": {"type":"string"},
                "subject": {"type":"string"},
                "topic": {"type":"string"},
                "resource_type": {"type":"string","enum":["notes","lab_sheet"]},
                "status": {"type":"string"},
                "language": {"type":"string"},
                "description": {"type":"string"}
              }
            }"#,
        )
        .expect("write custom schema");

        let templates = list_document_templates(Some(&dir));
        let types: Vec<&str> = templates.iter().map(|t| t.resource_type.as_str()).collect();
        assert_eq!(types, vec!["notes", "lab_sheet"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn scaffolds_valid_documents_for_every_type_and_rejects_duplicate_ids() {
        let dir = temp_dir("scaffold");
        let templates = list_document_templates(None);
        assert_eq!(templates.len(), 8);

        for tpl in &templates {
            let req = ScaffoldDocumentRequest {
                resource_type: tpl.resource_type.clone(),
                title: format!("Sample {}: Title", tpl.label),
                subject: "Mathematics".to_owned(),
                topic: "Linear Algebra".to_owned(),
                slug: None,
                description: None,
                language: None,
            };
            let doc = scaffold_document(&req, Some(&dir)).expect("scaffold should pass schema");
            assert!(
                validate_front_matter_with_schema(&doc.content, None, None).is_empty(),
                "scaffold for {} failed validation",
                tpl.resource_type
            );
            assert!(doc.id.starts_with("mathematics.linear-algebra."));
        }

        // Write one file and verify duplicate ID is caught
        let first = scaffold_document(
            &ScaffoldDocumentRequest {
                resource_type: "notes".to_owned(),
                title: "Chain Rule".to_owned(),
                subject: "mathematics".to_owned(),
                topic: "calculus".to_owned(),
                slug: None,
                description: None,
                language: None,
            },
            Some(&dir),
        )
        .expect("first scaffold");
        assert_eq!(first.id, "mathematics.calculus.chain-rule");
        std::fs::write(dir.join("chain-rule.md"), &first.content).expect("write first");

        let dup_err = scaffold_document(
            &ScaffoldDocumentRequest {
                resource_type: "notes".to_owned(),
                title: "Chain Rule".to_owned(),
                subject: "mathematics".to_owned(),
                topic: "calculus".to_owned(),
                slug: None,
                description: None,
                language: None,
            },
            Some(&dir),
        )
        .expect_err("duplicate ID must fail");
        assert!(matches!(dup_err, TemplateError::DuplicateId(_)));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
