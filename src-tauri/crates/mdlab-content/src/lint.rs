use comrak::nodes::{AstNode, NodeValue};
use comrak::{parse_document, Arena};
use mdlab_render::{build_comrak_options, RenderOptions};
use serde::{Deserialize, Serialize};

use crate::frontmatter::extract_front_matter;
use crate::workspace::{Severity, WorkspaceIssue, WorkspaceIssueKind};

/// Individually switchable authoring lint rules.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LintRuleConfig {
    /// Warn when an H1 (`# ...`) heading appears in the Markdown body.
    pub h1_in_body: bool,
    /// Warn when headings skip a level (for example H2 followed directly by H4).
    pub skipped_heading_levels: bool,
    /// Warn when YAML front matter is absent or omits a non-empty `description`.
    pub missing_description: bool,
    /// Warn when a `[!SOLUTION]` callout appears without a matching `[!QUESTION]`.
    pub orphan_solution: bool,
}

impl Default for LintRuleConfig {
    fn default() -> Self {
        Self {
            h1_in_body: true,
            skipped_heading_levels: true,
            missing_description: true,
            orphan_solution: true,
        }
    }
}

impl LintRuleConfig {
    /// Returns a configuration with every lint rule turned off.
    pub fn all_disabled() -> Self {
        Self {
            h1_in_body: false,
            skipped_heading_levels: false,
            missing_description: false,
            orphan_solution: false,
        }
    }

    /// Returns true if all rules are disabled.
    pub fn is_all_disabled(&self) -> bool {
        !self.h1_in_body
            && !self.skipped_heading_levels
            && !self.missing_description
            && !self.orphan_solution
    }

    /// Enables or disables a single [`LintRule`].
    pub fn set_rule(&mut self, rule: LintRule, enabled: bool) {
        match rule {
            LintRule::H1InBody => self.h1_in_body = enabled,
            LintRule::SkippedHeadingLevels => self.skipped_heading_levels = enabled,
            LintRule::MissingDescription => self.missing_description = enabled,
            LintRule::OrphanSolution => self.orphan_solution = enabled,
        }
    }
}

/// Identifier for a single authoring lint rule.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LintRule {
    H1InBody,
    SkippedHeadingLevels,
    MissingDescription,
    OrphanSolution,
}

/// Runs authoring lint checks on a Markdown document source string.
pub fn lint_document(
    source: &str,
    file_label: &str,
    rules: &LintRuleConfig,
) -> Vec<WorkspaceIssue> {
    if rules.is_all_disabled() {
        return Vec::new();
    }

    let options = build_comrak_options(&RenderOptions::default());
    let arena = Arena::new();
    let ast = parse_document(&arena, source, &options);
    lint_ast(ast, source, file_label, rules)
}

/// Runs authoring lint checks against an already-parsed comrak AST and its source text.
pub fn lint_ast<'a>(
    ast: &'a AstNode<'a>,
    source: &str,
    file_label: &str,
    rules: &LintRuleConfig,
) -> Vec<WorkspaceIssue> {
    if rules.is_all_disabled() {
        return Vec::new();
    }

    let mut issues = Vec::new();

    if rules.missing_description {
        check_missing_description(source, file_label, &mut issues);
    }

    if rules.h1_in_body || rules.skipped_heading_levels || rules.orphan_solution {
        let mut last_heading_level: Option<u8> = None;
        let mut has_open_question = false;

        for node in ast.descendants() {
            let line = node_start_line(node);
            match &node.data.borrow().value {
                NodeValue::Heading(heading) => {
                    has_open_question = false;
                    let level = heading.level;

                    if rules.h1_in_body && level == 1 {
                        issues.push(WorkspaceIssue {
                            file: file_label.to_owned(),
                            line,
                            severity: Severity::Warning,
                            kind: WorkspaceIssueKind::AuthoringLint,
                            message: "lint(h1-in-body): avoid H1 (`#`) inside the document body; use front matter `title` instead".to_owned(),
                        });
                    }

                    if rules.skipped_heading_levels {
                        match last_heading_level {
                            Some(prev) if level > prev + 1 => {
                                issues.push(WorkspaceIssue {
                                    file: file_label.to_owned(),
                                    line,
                                    severity: Severity::Warning,
                                    kind: WorkspaceIssueKind::AuthoringLint,
                                    message: format!(
                                        "lint(skipped-heading-levels): skipped heading level from H{prev} to H{level}"
                                    ),
                                });
                            }
                            None if level > 2 => {
                                issues.push(WorkspaceIssue {
                                    file: file_label.to_owned(),
                                    line,
                                    severity: Severity::Warning,
                                    kind: WorkspaceIssueKind::AuthoringLint,
                                    message: format!(
                                        "lint(skipped-heading-levels): first body heading is H{level}; start at H2 (or H1)"
                                    ),
                                });
                            }
                            _ => {}
                        }
                        last_heading_level = Some(level);
                    }
                }
                NodeValue::BlockQuote if rules.orphan_solution => {
                    if let Some(tag) = detect_question_or_solution_tag(node) {
                        match tag {
                            CalloutKind::Question => has_open_question = true,
                            CalloutKind::Solution => {
                                if has_open_question {
                                    has_open_question = false;
                                } else {
                                    issues.push(WorkspaceIssue {
                                        file: file_label.to_owned(),
                                        line,
                                        severity: Severity::Warning,
                                        kind: WorkspaceIssueKind::AuthoringLint,
                                        message: "lint(orphan-solution): `[!SOLUTION]` callout has no preceding `[!QUESTION]`".to_owned(),
                                    });
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }

    issues
}

fn check_missing_description(source: &str, file_label: &str, issues: &mut Vec<WorkspaceIssue>) {
    let Some(yaml) = extract_front_matter(source) else {
        issues.push(WorkspaceIssue {
            file: file_label.to_owned(),
            line: Some(1),
            severity: Severity::Warning,
            kind: WorkspaceIssueKind::AuthoringLint,
            message: "lint(missing-description): document is missing YAML front matter with a `description`".to_owned(),
        });
        return;
    };

    let Ok(parsed) = yaml_serde::from_str::<serde_json::Value>(yaml) else {
        return;
    };

    let missing = match parsed {
        serde_json::Value::Object(ref map) => match map.get("description") {
            Some(serde_json::Value::String(text)) => text.trim().is_empty(),
            Some(serde_json::Value::Null) | None => true,
            Some(_) => false,
        },
        _ => true,
    };

    if missing {
        issues.push(WorkspaceIssue {
            file: file_label.to_owned(),
            line: Some(1),
            severity: Severity::Warning,
            kind: WorkspaceIssueKind::AuthoringLint,
            message: "lint(missing-description): front matter is missing a non-empty `description`"
                .to_owned(),
        });
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CalloutKind {
    Question,
    Solution,
}

fn detect_question_or_solution_tag<'a>(blockquote: &'a AstNode<'a>) -> Option<CalloutKind> {
    let first_para = blockquote.first_child()?;
    if !matches!(first_para.data.borrow().value, NodeValue::Paragraph) {
        return None;
    }
    let first_inline = first_para.first_child()?;
    let borrowed = first_inline.data.borrow();
    let NodeValue::Text(ref text) = borrowed.value else {
        return None;
    };
    let trimmed = text.trim_start();
    for (tag, kind) in [
        ("[!QUESTION]", CalloutKind::Question),
        ("[!SOLUTION]", CalloutKind::Solution),
    ] {
        let Some(rest) = trimmed.get(..tag.len()) else {
            continue;
        };
        if !rest.eq_ignore_ascii_case(tag) {
            continue;
        }
        let after = &trimmed[tag.len()..];
        let valid_boundary = after.is_empty()
            || after.starts_with(char::is_whitespace)
            || after.starts_with('\n')
            || after.starts_with('\r');
        if !valid_boundary {
            continue;
        }
        if after.is_empty() {
            let valid_next = match first_inline.next_sibling() {
                None => true,
                Some(next) => matches!(
                    next.data.borrow().value,
                    NodeValue::SoftBreak | NodeValue::LineBreak
                ),
            };
            if !valid_next {
                return None;
            }
        }
        return Some(kind);
    }
    None
}

fn node_start_line<'a>(node: &'a AstNode<'a>) -> Option<usize> {
    let line = node.data.borrow().sourcepos.start.line;
    if line > 0 {
        Some(line)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc_with_frontmatter(body: &str) -> String {
        format!(
            "---\nid: sample-doc\ntitle: Sample\ndescription: A short summary.\n---\n\n{body}"
        )
    }

    #[test]
    fn h1_in_body_warns_and_can_be_disabled() {
        let md = doc_with_frontmatter("# Body Title\n\nHello.");
        let enabled = lint_document(&md, "sample.md", &LintRuleConfig::default());
        assert_eq!(enabled.len(), 1);
        assert_eq!(enabled[0].severity, Severity::Warning);
        assert_eq!(enabled[0].kind, WorkspaceIssueKind::AuthoringLint);
        assert!(enabled[0].message.contains("h1-in-body"));

        let cfg = LintRuleConfig {
            h1_in_body: false,
            ..Default::default()
        };
        let disabled = lint_document(&md, "sample.md", &cfg);
        assert!(disabled.is_empty(), "expected no warnings: {disabled:?}");
    }

    #[test]
    fn skipped_heading_levels_warns_and_can_be_disabled() {
        let md = doc_with_frontmatter("## Section\n\n#### Deep Subsection\n\nText.");
        let enabled = lint_document(&md, "sample.md", &LintRuleConfig::default());
        assert_eq!(enabled.len(), 1);
        assert!(enabled[0].message.contains("skipped-heading-levels"));
        assert!(enabled[0].message.contains("H2 to H4"));

        let cfg = LintRuleConfig {
            skipped_heading_levels: false,
            ..Default::default()
        };
        let disabled = lint_document(&md, "sample.md", &cfg);
        assert!(disabled.is_empty(), "expected no warnings: {disabled:?}");
    }

    #[test]
    fn sequential_headings_starting_at_h2_do_not_warn() {
        let md = doc_with_frontmatter("## Section\n\n### Subsection\n\n## Next\n");
        let issues = lint_document(&md, "sample.md", &LintRuleConfig::default());
        assert!(issues.is_empty(), "unexpected warnings: {issues:?}");
    }

    #[test]
    fn missing_description_warns_and_can_be_disabled() {
        let md = "---\nid: no-desc\ntitle: No Desc\n---\n\n## Intro\n\nBody.\n";
        let enabled = lint_document(md, "no-desc.md", &LintRuleConfig::default());
        assert_eq!(enabled.len(), 1);
        assert!(enabled[0].message.contains("missing-description"));

        let empty_desc = "---\nid: empty-desc\ndescription: \"   \"\n---\n\n## Intro\n";
        let empty_issues = lint_document(empty_desc, "empty.md", &LintRuleConfig::default());
        assert_eq!(empty_issues.len(), 1);
        assert!(empty_issues[0].message.contains("missing-description"));

        let cfg = LintRuleConfig {
            missing_description: false,
            ..Default::default()
        };
        assert!(lint_document(md, "no-desc.md", &cfg).is_empty());
        assert!(lint_document(empty_desc, "empty.md", &cfg).is_empty());
    }

    #[test]
    fn orphan_solution_warns_and_can_be_disabled() {
        let md = doc_with_frontmatter(
            "## Practice\n\n> [!SOLUTION]\n> Solution without question.\n",
        );
        let enabled = lint_document(&md, "orphan.md", &LintRuleConfig::default());
        assert_eq!(enabled.len(), 1);
        assert!(enabled[0].message.contains("orphan-solution"));

        let cfg = LintRuleConfig {
            orphan_solution: false,
            ..Default::default()
        };
        let disabled = lint_document(&md, "orphan.md", &cfg);
        assert!(disabled.is_empty(), "expected no warnings: {disabled:?}");
    }

    #[test]
    fn paired_question_and_solution_does_not_warn() {
        let md = doc_with_frontmatter(
            "## Practice\n\n> [!QUESTION] Derivative\n> Differentiate $x^2$.\n\n> [!SOLUTION]\n> $2x$.\n",
        );
        let issues = lint_document(&md, "paired.md", &LintRuleConfig::default());
        assert!(issues.is_empty(), "unexpected warnings: {issues:?}");
    }

    #[test]
    fn second_solution_without_second_question_warns() {
        let md = doc_with_frontmatter(
            "## Practice\n\n> [!QUESTION]\n> Q1\n\n> [!SOLUTION]\n> S1\n\n> [!SOLUTION]\n> S2\n",
        );
        let issues = lint_document(&md, "extra.md", &LintRuleConfig::default());
        assert_eq!(issues.len(), 1);
        assert!(issues[0].message.contains("orphan-solution"));
    }
}
