use std::collections::{BTreeMap, HashSet};
use std::fmt;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Front matter as defined by `schemas/frontmatter.schema.json`.
///
/// Known fields are typed. Fields added to the schema later are preserved in
/// [`FrontMatter::extra`] instead of being silently dropped. Unknown fields are
/// rejected because validation runs against the supplied schema before this
/// struct is produced.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrontMatter {
    pub id: String,
    pub title: String,
    pub subject: String,
    pub topic: String,
    pub resource_type: String,
    #[serde(default)]
    pub academic_level: Option<String>,
    #[serde(default)]
    pub author: Option<Author>,
    pub status: String,
    pub language: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub description: String,
    #[serde(default)]
    pub order: Option<u32>,
    #[serde(default)]
    pub related: Vec<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

/// `author` object embedded in front matter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Author {
    pub name: String,
    #[serde(rename = "type")]
    pub author_type: String,
}

/// Category of a front matter problem.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum IssueKind {
    MissingFrontMatter,
    InvalidYaml,
    Schema,
    IdSubjectTopicMismatch,
    RelatedSelfReference,
    RelatedMissingTarget,
}

/// One front matter validation problem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub kind: IssueKind,
    pub path: String,
    pub message: String,
}

impl Issue {
    fn new(kind: IssueKind, path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            kind,
            path: path.into(),
            message: message.into(),
        }
    }
}

impl fmt::Display for Issue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.path.is_empty() {
            f.write_str(&self.message)
        } else {
            write!(f, "{}: {}", self.path, self.message)
        }
    }
}

/// Failure to extract, parse, validate, or type a front matter block.
#[derive(Debug)]
pub enum FrontMatterError {
    Missing,
    Yaml(yaml_serde::Error),
    Invalid(Vec<Issue>),
    Typed(serde_json::Error),
}

impl FrontMatterError {
    /// Validation issues when parsing failed because the front matter was invalid.
    pub fn issues(&self) -> &[Issue] {
        match self {
            Self::Invalid(issues) => issues,
            _ => &[],
        }
    }
}

impl fmt::Display for FrontMatterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing => f.write_str("no front matter block at the top of the file"),
            Self::Yaml(error) => write!(f, "front matter is not valid YAML: {error}"),
            Self::Invalid(issues) => {
                let details = issues
                    .iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
                    .join("; ");
                write!(f, "front matter failed validation: {details}")
            }
            Self::Typed(error) => write!(f, "front matter could not be typed: {error}"),
        }
    }
}

impl std::error::Error for FrontMatterError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Yaml(error) => Some(error),
            Self::Typed(error) => Some(error),
            _ => None,
        }
    }
}

/// Extracts the YAML between the opening and closing `---` delimiters.
///
/// The opening delimiter must be the first line of the file. CRLF and a UTF-8
/// BOM are accepted.
pub fn extract_front_matter(source: &str) -> Option<&str> {
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let rest = source
        .strip_prefix("---\n")
        .or_else(|| source.strip_prefix("---\r\n"))?;

    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        let content = line.strip_suffix('\n').unwrap_or(line);
        let content = content.strip_suffix('\r').unwrap_or(content);
        if content == "---" {
            return Some(&rest[..offset]);
        }
        offset += line.len();
    }

    None
}

/// Parses and types a front matter block.
///
/// The block is validated against the bundled front matter schema first, so
/// unknown fields, wrong types, invalid enums, and missing required fields are
/// returned as [`FrontMatterError::Invalid`].
pub fn parse_front_matter(source: &str) -> Result<FrontMatter, FrontMatterError> {
    let yaml = extract_front_matter(source).ok_or(FrontMatterError::Missing)?;
    let value = parse_yaml(yaml).map_err(FrontMatterError::Yaml)?;
    let issues = schema_issues(&value, None);
    if !issues.is_empty() {
        return Err(FrontMatterError::Invalid(issues));
    }
    serde_json::from_value(value).map_err(FrontMatterError::Typed)
}

/// Validates a document's front matter against the bundled schema.
///
/// Schema, id/subject/topic, and self-reference checks are always local.
/// Cross-file `related` targets are only checked when `library_ids` is
/// supplied, because the workspace has to collect every document's id first.
pub fn validate_front_matter(source: &str, library_ids: Option<&HashSet<String>>) -> Vec<Issue> {
    validate_front_matter_with_schema(source, library_ids, None)
}

/// Validates a document's front matter against an optional project-supplied JSON Schema.
pub fn validate_front_matter_with_schema(
    source: &str,
    library_ids: Option<&HashSet<String>>,
    schema_json: Option<&str>,
) -> Vec<Issue> {
    let Some(yaml) = extract_front_matter(source) else {
        return vec![Issue::new(
            IssueKind::MissingFrontMatter,
            "",
            "no front matter block at the top of the file",
        )];
    };

    let value = match parse_yaml(yaml) {
        Ok(value) => value,
        Err(error) => {
            return vec![Issue::new(
                IssueKind::InvalidYaml,
                "",
                format!("front matter is not valid YAML: {error}"),
            )];
        }
    };

    let mut issues = schema_issues(&value, schema_json);

    if let Some(id) = value.get("id").and_then(Value::as_str) {
        let parts: Vec<&str> = id.split('.').collect();
        if parts.len() == 3 {
            let subject = value.get("subject").and_then(Value::as_str);
            let topic = value.get("topic").and_then(Value::as_str);
            if let (Some(subject), Some(topic)) = (subject, topic) {
                if parts[0] != subject || parts[1] != topic {
                    issues.push(Issue::new(
                        IssueKind::IdSubjectTopicMismatch,
                        "id",
                        "first two segments must equal subject and topic",
                    ));
                }
            }
        }
    }

    if let Some(related) = value.get("related").and_then(Value::as_array) {
        let own_id = value.get("id").and_then(Value::as_str);
        for (index, item) in related.iter().enumerate() {
            let Some(related_id) = item.as_str() else {
                continue;
            };
            if Some(related_id) == own_id {
                issues.push(Issue::new(
                    IssueKind::RelatedSelfReference,
                    format!("related/{index}"),
                    "a resource cannot relate to itself",
                ));
            } else if let Some(ids) = library_ids {
                if !ids.contains(related_id) {
                    issues.push(Issue::new(
                        IssueKind::RelatedMissingTarget,
                        format!("related/{index}"),
                        format!("no resource has id {related_id}"),
                    ));
                }
            }
        }
    }

    issues
}

pub(crate) fn extract_front_matter_id(source: &str) -> Option<String> {
    let yaml = extract_front_matter(source)?;
    let value = parse_yaml(yaml).ok()?;
    value
        .get("id")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn parse_yaml(raw: &str) -> Result<Value, yaml_serde::Error> {
    let value: Value = yaml_serde::from_str(raw)?;
    Ok(if value.is_null() {
        Value::Object(Map::new())
    } else {
        value
    })
}

fn schema_issues(value: &Value, custom_schema_json: Option<&str>) -> Vec<Issue> {
    if let Some(raw_schema) = custom_schema_json {
        let schema: Value = match serde_json::from_str(raw_schema) {
            Ok(s) => s,
            Err(err) => {
                return vec![Issue::new(
                    IssueKind::Schema,
                    "(schema)",
                    format!("invalid front matter schema JSON: {err}"),
                )];
            }
        };
        let validator = match jsonschema::draft202012::new(&schema) {
            Ok(v) => v,
            Err(err) => {
                return vec![Issue::new(
                    IssueKind::Schema,
                    "(schema)",
                    format!("invalid front matter schema: {err}"),
                )];
            }
        };
        return map_validator_errors(&validator, value);
    }

    map_validator_errors(front_matter_validator(), value)
}

fn map_validator_errors(validator: &jsonschema::Validator, value: &Value) -> Vec<Issue> {
    validator
        .iter_errors(value)
        .map(|error| {
            let path = error.instance_path().to_string();
            let path = if path.is_empty() {
                "(root)".to_owned()
            } else {
                path.trim_start_matches('/').to_owned()
            };
            Issue::new(IssueKind::Schema, path, error.to_string())
        })
        .collect()
}

fn front_matter_validator() -> &'static jsonschema::Validator {
    static VALIDATOR: OnceLock<jsonschema::Validator> = OnceLock::new();
    VALIDATOR.get_or_init(|| {
        let schema: Value = serde_json::from_str(FRONT_MATTER_SCHEMA)
            .expect("bundled front matter schema must be valid JSON");
        jsonschema::draft202012::new(&schema).expect("bundled front matter schema must compile")
    })
}

const FRONT_MATTER_SCHEMA: &str = include_str!("../../../../schemas/frontmatter.schema.json");

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "id: mathematics.calculus.sample\n\
title: Sample Resource\n\
subject: mathematics\n\
topic: calculus\n\
resource_type: notes\n\
status: draft\n\
language: en\n\
description: A valid description for tests.\n";

    fn document(base: &str, extra: &str) -> String {
        format!("---\n{base}{extra}---\n\nBody\n")
    }

    fn valid_document(extra: &str) -> String {
        document(BASE, extra)
    }

    #[test]
    fn parses_related_as_typed_ids() {
        let source = valid_document(
            "related:\n  - mathematics.calculus.introduction-to-differentiation\n  - mathematics.calculus.worked-examples\n",
        );
        let front_matter = parse_front_matter(&source).expect("valid front matter");
        assert_eq!(
            front_matter.related,
            vec![
                "mathematics.calculus.introduction-to-differentiation",
                "mathematics.calculus.worked-examples"
            ]
        );
    }

    #[test]
    fn parses_optional_fields() {
        let source = valid_document(
            "academic_level: undergraduate\n\
author:\n  name: JMC Academics\n  type: editorial\n\
tags:\n  - derivatives\n  - limits\n\
order: 2\n",
        );
        let front_matter = parse_front_matter(&source).expect("valid front matter");
        assert_eq!(
            front_matter.academic_level.as_deref(),
            Some("undergraduate")
        );
        assert_eq!(front_matter.author.expect("author").name, "JMC Academics");
        assert_eq!(front_matter.tags, vec!["derivatives", "limits"]);
        assert_eq!(front_matter.order, Some(2));
        assert!(front_matter.extra.is_empty());
    }

    #[test]
    fn accepts_crlf_and_a_bom() {
        let source = format!("\u{feff}{}", valid_document("").replace('\n', "\r\n"));
        let front_matter = parse_front_matter(&source).expect("valid CRLF front matter");
        assert_eq!(front_matter.id, "mathematics.calculus.sample");
    }

    #[test]
    fn reports_unknown_fields() {
        let source = valid_document("descripton: Misspelled key\n");
        let error = parse_front_matter(&source).expect_err("unknown field must fail");
        assert!(matches!(error, FrontMatterError::Invalid(_)));
        assert!(error
            .issues()
            .iter()
            .any(|issue| issue.kind == IssueKind::Schema && issue.message.contains("descripton")));
    }

    #[test]
    fn reports_invalid_enum_values() {
        let source = document(&BASE.replace("status: draft", "status: live"), "");
        let error = parse_front_matter(&source).expect_err("invalid status must fail");
        assert!(error
            .issues()
            .iter()
            .any(|issue| issue.kind == IssueKind::Schema));
    }

    #[test]
    fn reports_duplicate_related_ids() {
        let source = valid_document(
            "related:\n  - mathematics.calculus.sample\n  - mathematics.calculus.sample\n",
        );
        let error = parse_front_matter(&source).expect_err("duplicate related ids must fail");
        assert!(error
            .issues()
            .iter()
            .any(|issue| issue.kind == IssueKind::Schema));
    }

    #[test]
    fn reports_id_subject_topic_mismatch() {
        let source = document(
            &BASE.replace("subject: mathematics", "subject: physics"),
            "",
        );
        let issues = validate_front_matter(&source, None);
        assert!(issues
            .iter()
            .any(|issue| issue.kind == IssueKind::IdSubjectTopicMismatch));
    }

    #[test]
    fn reports_self_related_even_without_a_library() {
        let source = valid_document("related:\n  - mathematics.calculus.sample\n");
        let issues = validate_front_matter(&source, None);
        assert!(issues
            .iter()
            .any(|issue| issue.kind == IssueKind::RelatedSelfReference));
    }

    #[test]
    fn does_not_report_unresolved_related_without_library_ids() {
        let source = valid_document("related:\n  - mathematics.calculus.not-in-library\n");
        let issues = validate_front_matter(&source, None);
        assert!(issues.is_empty(), "unexpected issues: {issues:?}");
    }

    #[test]
    fn reports_unresolved_related_only_when_library_ids_are_supplied() {
        let source = valid_document("related:\n  - mathematics.calculus.present\n");
        let mut ids = HashSet::new();
        ids.insert("mathematics.calculus.present".to_owned());

        let issues = validate_front_matter(&source, Some(&ids));
        assert!(issues.is_empty(), "unexpected issues: {issues:?}");

        let other_source = valid_document("related:\n  - mathematics.calculus.missing\n");
        let issues = validate_front_matter(&other_source, Some(&ids));
        assert!(issues
            .iter()
            .any(|issue| issue.kind == IssueKind::RelatedMissingTarget
                && issue.message.contains("mathematics.calculus.missing")));
    }

    #[test]
    fn reports_missing_front_matter() {
        let issues = validate_front_matter("# Just a heading\n", None);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, IssueKind::MissingFrontMatter);
    }

    #[test]
    fn reports_invalid_yaml() {
        let issues = validate_front_matter("---\nid: [unclosed\n---\n\nBody\n", None);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, IssueKind::InvalidYaml);
    }

    #[test]
    fn valid_front_matter_has_no_issues() {
        assert!(validate_front_matter(&valid_document(""), None).is_empty());
    }
}
