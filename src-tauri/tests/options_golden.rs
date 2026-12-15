use std::path::{Path, PathBuf};

use markdownlab_lib::render::{
    render_markdown_with_options, MathOutputMode, RenderError, RenderOptions,
};

mod common;
use common::normalize_newlines;

const FIXTURE: &str = "options";

fn fixture_path(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join(format!("{name}.md"))
}

fn golden_path(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("golden")
        .join(format!("{name}.golden.html"))
}

fn render_with(options: &RenderOptions) -> String {
    let source = normalize_newlines(
        &std::fs::read_to_string(fixture_path(FIXTURE)).expect("read options fixture"),
    );
    normalize_newlines(
        &render_markdown_with_options(&source, options)
            .expect("options fixture should render")
            .html,
    )
}

fn assert_golden(case: &str, html: &str) {
    let path = golden_path(case);
    if std::env::var("UPDATE_GOLDEN").as_deref() == Ok("1") {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).expect("create golden directory");
        }
        std::fs::write(&path, html).expect("write golden file");
    }

    let expected = normalize_newlines(
        &std::fs::read_to_string(&path).unwrap_or_else(|err| panic!("read golden {case}: {err}")),
    );
    assert_eq!(
        html, expected,
        "Rendered HTML drifted from golden for render option case: {case}"
    );
}

#[test]
fn default_options_reproduce_the_frozen_baseline() {
    assert_golden("options-default", &render_with(&RenderOptions::default()));
}

#[test]
fn raw_html_can_be_escaped() {
    let options = RenderOptions {
        allow_raw_html: false,
        ..RenderOptions::default()
    };
    assert_golden("options-no-raw-html", &render_with(&options));
}

#[test]
fn source_positions_can_be_disabled() {
    let options = RenderOptions {
        emit_source_positions: false,
        ..RenderOptions::default()
    };
    assert_golden("options-no-sourcepos", &render_with(&options));
}

#[test]
fn finished_math_html_is_a_configured_output_mode() {
    let options = RenderOptions {
        math_output: MathOutputMode::Html,
        ..RenderOptions::default()
    };
    assert_golden("options-math-html", &render_with(&options));
}

#[test]
fn publishing_preset_omits_editor_affordances() {
    assert_golden(
        "options-publishing",
        &render_with(&RenderOptions::publishing()),
    );
}

#[test]
fn finished_math_html_requires_the_math_engine() {
    let source = normalize_newlines(
        &std::fs::read_to_string(fixture_path("math-heavy")).expect("read math fixture"),
    );
    let options = RenderOptions {
        math_output: MathOutputMode::Html,
        ..RenderOptions::default()
    };

    let error = render_markdown_with_options(&source, &options)
        .expect_err("math HTML output requires an engine");
    assert!(matches!(error, RenderError::MathEngineUnavailable));
}
