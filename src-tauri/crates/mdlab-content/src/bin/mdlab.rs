use std::path::PathBuf;
use std::process::ExitCode;

use mdlab_content::{
    validate_workspace, LintRule, LintRuleConfig, Severity, WorkspaceValidationOptions,
};
use mdlab_render::{
    render_markdown_with_options, MathEngineConfig, MathOutputMode, RawHtmlPolicy, RenderOptions,
};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args[0] == "-h" || args[0] == "--help" {
        print_usage();
        return ExitCode::SUCCESS;
    }

    match args[0].as_str() {
        "validate" => run_validate(&args[1..]),
        "render" => run_render(&args[1..]),
        other => {
            eprintln!("Unknown subcommand: {other}");
            print_usage();
            ExitCode::from(2)
        }
    }
}

fn run_validate(args: &[String]) -> ExitCode {
    let mut target: Option<PathBuf> = None;
    let mut json_output = false;
    let mut options = WorkspaceValidationOptions::default();

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--frontmatter-schema" => {
                i += 1;
                let Some(val) = args.get(i) else {
                    eprintln!("Missing value for --frontmatter-schema");
                    return ExitCode::from(2);
                };
                options.frontmatter_schema_path = Some(PathBuf::from(val));
            }
            "--quiz-schema" => {
                i += 1;
                let Some(val) = args.get(i) else {
                    eprintln!("Missing value for --quiz-schema");
                    return ExitCode::from(2);
                };
                options.quiz_schema_path = Some(PathBuf::from(val));
            }
            "--raw-html" => {
                i += 1;
                let Some(val) = args.get(i) else {
                    eprintln!("Missing value for --raw-html");
                    return ExitCode::from(2);
                };
                options.raw_html_policy = match val.as_str() {
                    "allow" => RawHtmlPolicy::Allow,
                    "warn" => RawHtmlPolicy::Warn,
                    "reject" => RawHtmlPolicy::Reject,
                    other => {
                        eprintln!("Invalid --raw-html mode '{other}' (expected allow|warn|reject)");
                        return ExitCode::from(2);
                    }
                };
            }
            "--max-image-bytes" => {
                i += 1;
                let Some(val) = args.get(i) else {
                    eprintln!("Missing value for --max-image-bytes");
                    return ExitCode::from(2);
                };
                match val.parse::<u64>() {
                    Ok(bytes) => options.max_image_bytes = bytes,
                    Err(_) => {
                        eprintln!("Invalid --max-image-bytes integer '{val}'");
                        return ExitCode::from(2);
                    }
                }
            }
            "--no-lint" => {
                i += 1;
                let Some(val) = args.get(i) else {
                    eprintln!("Missing value for --no-lint");
                    return ExitCode::from(2);
                };
                match val.as_str() {
                    "all" => options.lint_rules = LintRuleConfig::all_disabled(),
                    "h1-in-body" => options.lint_rules.set_rule(LintRule::H1InBody, false),
                    "skipped-heading-levels" | "skipped-headings" => {
                        options
                            .lint_rules
                            .set_rule(LintRule::SkippedHeadingLevels, false);
                    }
                    "missing-description" => {
                        options
                            .lint_rules
                            .set_rule(LintRule::MissingDescription, false);
                    }
                    "orphan-solution" => {
                        options.lint_rules.set_rule(LintRule::OrphanSolution, false);
                    }
                    other => {
                        eprintln!(
                            "Unknown --no-lint rule '{other}' (expected h1-in-body|skipped-heading-levels|missing-description|orphan-solution|all)"
                        );
                        return ExitCode::from(2);
                    }
                }
            }
            "--json" => json_output = true,
            flag if flag.starts_with('-') => {
                eprintln!("Unknown flag: {flag}");
                return ExitCode::from(2);
            }
            path => {
                target = Some(PathBuf::from(path));
            }
        }
        i += 1;
    }

    let root = target.unwrap_or_else(|| PathBuf::from("."));
    let report = match validate_workspace(&root, &options) {
        Ok(report) => report,
        Err(err) => {
            eprintln!("Validation failed: {err}");
            return ExitCode::from(1);
        }
    };

    if json_output {
        match serde_json::to_string_pretty(&report) {
            Ok(json) => println!("{json}"),
            Err(err) => {
                eprintln!("Failed to serialize report: {err}");
                return ExitCode::from(1);
            }
        }
    } else {
        for issue in &report.issues {
            let sev = match issue.severity {
                Severity::Error => "ERROR",
                Severity::Warning => "WARN ",
            };
            let loc = match issue.line {
                Some(line) => format!("{}:{line}", issue.file),
                None => issue.file.clone(),
            };
            println!("{sev} {loc}: {}", issue.message);
        }
        println!(
            "Checked {} file(s): {} error(s), {} warning(s)",
            report.files_checked, report.error_count, report.warning_count
        );
    }

    if report.has_errors() {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}

fn run_render(args: &[String]) -> ExitCode {
    let mut target: Option<PathBuf> = None;
    let mut options = RenderOptions::publishing();
    options.math_engine = Some(MathEngineConfig::katex_node());

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--editor" => {
                options = RenderOptions::default();
            }
            "--publishing" => {
                options = RenderOptions::publishing();
                options.math_engine = Some(MathEngineConfig::katex_node());
            }
            "--math-engine" => {
                i += 1;
                let Some(val) = args.get(i) else {
                    eprintln!("Missing value for --math-engine");
                    return ExitCode::from(2);
                };
                match val.as_str() {
                    "placeholder" => options.math_output = MathOutputMode::Placeholder,
                    "katex" => {
                        options.math_output = MathOutputMode::Html;
                        options.math_engine = Some(MathEngineConfig::katex_node());
                    }
                    "mathjax" => {
                        options.math_output = MathOutputMode::Html;
                        options.math_engine = Some(MathEngineConfig::mathjax_node());
                    }
                    other => {
                        eprintln!("Unknown math engine: {other}");
                        return ExitCode::from(2);
                    }
                }
            }
            "--raw-html" => {
                i += 1;
                let Some(val) = args.get(i) else {
                    eprintln!("Missing value for --raw-html");
                    return ExitCode::from(2);
                };
                match val.as_str() {
                    "allow" => {
                        options.allow_raw_html = true;
                        options.raw_html_policy = RawHtmlPolicy::Allow;
                    }
                    "warn" => {
                        options.allow_raw_html = true;
                        options.raw_html_policy = RawHtmlPolicy::Warn;
                    }
                    "reject" => {
                        options.allow_raw_html = true;
                        options.raw_html_policy = RawHtmlPolicy::Reject;
                    }
                    "escape" => {
                        options.allow_raw_html = false;
                    }
                    other => {
                        eprintln!("Invalid --raw-html mode: {other}");
                        return ExitCode::from(2);
                    }
                }
            }
            flag if flag.starts_with('-') => {
                eprintln!("Unknown flag: {flag}");
                return ExitCode::from(2);
            }
            path => {
                target = Some(PathBuf::from(path));
            }
        }
        i += 1;
    }

    let Some(file_path) = target else {
        eprintln!("Missing input Markdown file for `render`");
        return ExitCode::from(2);
    };
    options.source_path = Some(file_path.to_string_lossy().into_owned());

    let source = match std::fs::read_to_string(&file_path) {
        Ok(src) => src,
        Err(err) => {
            eprintln!("Could not read {}: {err}", file_path.display());
            return ExitCode::from(1);
        }
    };

    match render_markdown_with_options(&source, &options) {
        Ok(res) => {
            for warn in &res.raw_html_warnings {
                eprintln!("WARN {}", warn.message);
            }
            for issue in &res.math_issues {
                eprintln!(
                    "WARN line {}: {} math error: {}",
                    issue.line, issue.engine, issue.message
                );
            }
            for issue in &res.structured_issues {
                eprintln!(
                    "ERROR line {}: {} block: {}",
                    issue.line, issue.language, issue.message
                );
            }
            print!("{}", res.html);
            if res.structured_issues.is_empty() && res.math_issues.is_empty() {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(1)
            }
        }
        Err(err) => {
            eprintln!("ERROR {err}");
            ExitCode::from(1)
        }
    }
}

fn print_usage() {
    println!(
        "mdlab — MarkdownLab content validation and rendering CLI\n\n\
         USAGE:\n  \
           mdlab validate <folder-or-file> [--frontmatter-schema <path>] [--quiz-schema <path>] [--raw-html allow|warn|reject] [--max-image-bytes <n>] [--no-lint <rule|all>] [--json]\n  \
           mdlab render <file> [--publishing|--editor] [--math-engine placeholder|katex|mathjax] [--raw-html allow|warn|reject|escape]"
    );
}
