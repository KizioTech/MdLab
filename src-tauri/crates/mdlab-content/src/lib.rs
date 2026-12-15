//! Typed parsing and validation for the structured Markdown content set.

pub mod frontmatter;

pub use frontmatter::{
    extract_front_matter, parse_front_matter, validate_front_matter, Author, FrontMatter,
    FrontMatterError, Issue, IssueKind,
};
