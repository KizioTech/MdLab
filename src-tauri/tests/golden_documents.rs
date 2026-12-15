use std::path::{Path, PathBuf};

use markdownlab_lib::render::render_markdown;

mod common;
use common::{canonicalize_html, normalize_newlines};

const CASES: &[&str] = &["math-heavy", "callouts", "structured"];

fn golden_path(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("golden")
        .join(format!("{name}.golden.html"))
}

fn fixture_path(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join(format!("{name}.md"))
}

#[test]
fn representative_documents_match_frozen_html() {
    let update = std::env::var("UPDATE_GOLDEN").as_deref() == Ok("1");
    let mut failures = Vec::new();

    for name in CASES {
        let source = normalize_newlines(
            &std::fs::read_to_string(fixture_path(name))
                .unwrap_or_else(|err| panic!("read fixture {name}: {err}")),
        );
        let rendered = canonicalize_html(
            &render_markdown(&source)
                .unwrap_or_else(|err| panic!("render fixture {name}: {err}"))
                .html,
        );
        let path = golden_path(name);

        if update {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).expect("create golden directory");
            }
            std::fs::write(&path, &rendered).expect("write golden file");
        }

        let expected = canonicalize_html(
            &std::fs::read_to_string(&path)
                .unwrap_or_else(|err| panic!("read golden {name}: {err}")),
        );
        if rendered != expected {
            failures.push(name.to_string());
        }
    }

    assert!(
        failures.is_empty(),
        "Rendered HTML drifted from frozen goldens for: {}. Run with UPDATE_GOLDEN=1 only when the change is intentional.",
        failures.join(", ")
    );
}
