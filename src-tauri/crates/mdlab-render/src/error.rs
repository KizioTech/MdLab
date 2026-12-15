use thiserror::Error;

fn format_raw_html_rejection(file: Option<&str>, line: usize, snippet: &str) -> String {
    match file {
        Some(path) => format!("{path}:{line}: raw HTML is not allowed ({snippet})"),
        None => format!("line {line}: raw HTML is not allowed ({snippet})"),
    }
}

/// Errors produced while rendering a Markdown document.
///
/// This type is intentionally independent of the desktop app so the same
/// rendering code can be used by command-line build tools.
#[derive(Debug, Error)]
pub enum RenderError {
    #[error("I/O error while writing rendered HTML: {0}")]
    Io(#[from] std::io::Error),

    #[error("finished math HTML was requested, but no math engine is configured")]
    MathEngineUnavailable,

    #[error("math engine failed: {0}")]
    MathEngineFailed(String),

    #[error("{}", format_raw_html_rejection(.file.as_deref(), *.line, .snippet))]
    RawHtmlRejected {
        file: Option<String>,
        line: usize,
        snippet: String,
    },
}
