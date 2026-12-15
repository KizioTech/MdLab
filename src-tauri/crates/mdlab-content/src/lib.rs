//! Typed parsing and validation for the structured Markdown content set.

pub mod frontmatter;
pub mod workspace;

pub use frontmatter::{
    extract_front_matter, parse_front_matter, validate_front_matter,
    validate_front_matter_with_schema, Author, FrontMatter, FrontMatterError, Issue, IssueKind,
};
pub use workspace::{
    validate_workspace, Severity, WorkspaceIssue, WorkspaceIssueKind, WorkspaceValidationOptions,
    WorkspaceValidationReport,
};
