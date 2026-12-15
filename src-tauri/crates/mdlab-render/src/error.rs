use thiserror::Error;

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
}
