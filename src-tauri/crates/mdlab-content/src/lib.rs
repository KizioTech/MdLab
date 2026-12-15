//! Typed parsing and validation for the structured Markdown content set.

pub mod frontmatter;
pub mod lint;
pub mod templates;
pub mod workspace;

pub use frontmatter::{
    extract_front_matter, parse_front_matter, validate_front_matter,
    validate_front_matter_with_schema, Author, FrontMatter, FrontMatterError, Issue, IssueKind,
};
pub use lint::{lint_ast, lint_document, LintRule, LintRuleConfig};
pub use templates::{
    collect_existing_document_ids, list_document_templates, scaffold_document, slugify,
    DocumentTemplateInfo, ScaffoldDocumentRequest, ScaffoldedDocument, TemplateError,
};
pub use workspace::{
    check_document_images, resolve_local_target, validate_workspace, Severity, WorkspaceIssue,
    WorkspaceIssueKind, WorkspaceValidationOptions, WorkspaceValidationReport,
    DEFAULT_MAX_IMAGE_BYTES,
};
