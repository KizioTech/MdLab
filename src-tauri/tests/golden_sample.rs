use std::path::PathBuf;

use markdownlab_lib::export::pandoc::detect_pandoc;
use markdownlab_lib::export::{export_single_document, ExportSingleRequest};
use markdownlab_lib::fs::tree::scan_project_folder;
use markdownlab_lib::render::render_markdown;

fn canonicalize_html(s: &str) -> String {
    let normalized = s.replace("\r\n", "\n");
    let mut out = String::with_capacity(normalized.len());
    let mut cursor = 0;

    while let Some(rel) = normalized[cursor..].find("<pre ") {
        let start = cursor + rel;
        out.push_str(&normalized[cursor..start]);
        if let Some(end_rel) = normalized[start..].find('>') {
            let tag = &normalized[start + 5..start + end_rel];
            let mut attrs: Vec<&str> = tag.split_whitespace().collect();
            attrs.sort_unstable();
            out.push_str("<pre ");
            out.push_str(&attrs.join(" "));
            out.push('>');
            cursor = start + end_rel + 1;
        } else {
            out.push_str(&normalized[start..]);
            return out;
        }
    }
    out.push_str(&normalized[cursor..]);
    out
}

#[test]
fn sample_md_matches_golden_html() {
    let sample = include_str!("../../sample.md").replace("\r\n", "\n");
    let result = render_markdown(&sample).expect("sample.md should render cleanly");
    let rendered = canonicalize_html(&result.html);

    let golden_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("golden")
        .join("sample.golden.html");

    if std::env::var("UPDATE_GOLDEN").as_deref() == Ok("1") {
        if let Some(parent) = golden_path.parent() {
            std::fs::create_dir_all(parent).expect("create golden dir");
        }
        std::fs::write(&golden_path, &rendered).expect("write golden file");
    }

    let expected = std::fs::read_to_string(&golden_path).expect("read golden file");
    assert_eq!(
        rendered,
        canonicalize_html(&expected),
        "Rendered HTML for sample.md drifted from golden snapshot"
    );
}

#[test]
fn sample_md_extracts_toc_frontmatter_and_math() {
    let sample = include_str!("../../sample.md").replace("\r\n", "\n");
    let result = render_markdown(&sample).expect("sample.md should render");

    assert_eq!(result.front_matter.len(), 5);
    assert_eq!(result.front_matter[0].key, "title");
    assert_eq!(
        result.front_matter[0].values,
        vec!["MarkdownLab Feature Showcase"]
    );
    assert!(result
        .toc
        .iter()
        .any(|t| t.id == "markdownlab-showcase" && t.level == 1));
    assert!(result
        .toc
        .iter()
        .any(|t| t.id == "latex-mathematics" && t.level == 2));
    assert!(result
        .toc
        .iter()
        .any(|t| t.id == "mermaid-diagram" && t.level == 2));
    assert_eq!(result.math_segments.len(), 6);
    assert!(
        result.html.contains("<table data-sourcepos=\""),
        "Rendered HTML tables should carry data-sourcepos attributes for in-place preview editing"
    );
}

#[test]
fn renders_five_megabyte_markdown_without_error() {
    let para = "This paragraph tests **large document** throughput with $x^2 + y^2 = z^2$ and `inline` code across realistic Markdown prose.\n\n";
    let body_block = para.repeat(80);
    let mut large_doc = String::with_capacity(5 * 1024 * 1024 + 4096);
    let mut sec = 0usize;
    while large_doc.len() < 5 * 1024 * 1024 {
        sec += 1;
        large_doc.push_str(&format!("## Section {sec}\n\n"));
        large_doc.push_str(&body_block);
    }
    assert!(large_doc.len() >= 5 * 1024 * 1024);

    let result = render_markdown(&large_doc).expect("5 MB render should succeed");
    assert!(result.html.len() > large_doc.len());
    assert_eq!(result.toc.len(), sec);
}

#[test]
fn scans_two_thousand_file_project_cleanly() {
    let root = std::env::temp_dir().join("markdownlab_test_2000_files");
    let _ = std::fs::remove_dir_all(&root);
    for folder_idx in 0..20 {
        let dir = root.join(format!("group_{folder_idx:02}"));
        std::fs::create_dir_all(&dir).expect("mkdir");
        for file_idx in 0..100 {
            let file_path = dir.join(format!("note_{file_idx:03}.md"));
            std::fs::write(file_path, "# Note\nBody").expect("write note");
        }
    }

    let tree = scan_project_folder(&root.to_string_lossy()).expect("scan 2000 files");
    assert_eq!(tree.files.len(), 2000);
    assert_eq!(tree.tree.len(), 20);

    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn exports_standalone_html_and_stripped_markdown() {
    let dir = std::env::temp_dir().join("markdownlab_test_export_single");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("mkdir");

    let md = "---\ntitle: Exported\n---\n\n# Hello\nWorld\n";
    let html_out = dir.join("out.html");
    let md_out = dir.join("out-plain.md");
    let pandoc = detect_pandoc();

    let html_outcome = export_single_document(
        ExportSingleRequest {
            title: "Exported".to_owned(),
            markdown: md.to_owned(),
            rendered_body_html: None,
            source_path: None,
            output_path: html_out.to_string_lossy().into_owned(),
            format: "html".to_owned(),
            extra_css: None,
        },
        &pandoc,
    )
    .await
    .expect("html export");
    assert_eq!(html_outcome.status, "succeeded");
    let html_text = std::fs::read_to_string(&html_out).expect("read html");
    assert!(html_text.contains("<!doctype html>"));
    assert!(html_text.contains("<title>Exported</title>"));

    let md_outcome = export_single_document(
        ExportSingleRequest {
            title: "Exported".to_owned(),
            markdown: md.to_owned(),
            rendered_body_html: None,
            source_path: None,
            output_path: md_out.to_string_lossy().into_owned(),
            format: "stripped_md".to_owned(),
            extra_css: None,
        },
        &pandoc,
    )
    .await
    .expect("stripped md export");
    assert_eq!(md_outcome.status, "succeeded");
    let plain_text = std::fs::read_to_string(&md_out).expect("read md");
    assert_eq!(plain_text, "# Hello\nWorld\n");

    let _ = std::fs::remove_dir_all(&dir);
}
