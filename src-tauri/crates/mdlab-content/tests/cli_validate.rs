use std::path::Path;
use std::process::Command;

#[test]
fn cli_validate_exits_zero_on_valid_samples_and_nonzero_on_invalid_samples() {
    let bin = env!("CARGO_BIN_EXE_mdlab");
    let repo_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("..");
    let content_dir = repo_root.join("samples").join("content");
    let invalid_dir = repo_root.join("samples").join("invalid");

    if content_dir.is_dir() {
        let ok_out = Command::new(bin)
            .args(["validate", &content_dir.to_string_lossy()])
            .output()
            .expect("run mdlab validate on samples/content");
        assert!(
            ok_out.status.success(),
            "expected exit 0 on samples/content, got {:?}\nstdout: {}\nstderr: {}",
            ok_out.status.code(),
            String::from_utf8_lossy(&ok_out.stdout),
            String::from_utf8_lossy(&ok_out.stderr)
        );
    }

    if invalid_dir.is_dir() {
        let bad_out = Command::new(bin)
            .args(["validate", &invalid_dir.to_string_lossy()])
            .output()
            .expect("run mdlab validate on samples/invalid");
        assert!(
            !bad_out.status.success(),
            "expected non-zero exit on samples/invalid"
        );
        let stdout = String::from_utf8_lossy(&bad_out.stdout);
        assert!(stdout.contains("bad-status.md"));
        assert!(stdout.contains("duplicate-id-b.md"));
        assert!(stdout.contains("quiz-answer-out-of-range.md"));
    }
}
