use serde::Serialize;
use thiserror::Error;

/// Unified application error type returned by Tauri commands.
#[derive(Debug, Error)]
pub enum AppError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Invalid path: {0}")]
    InvalidPath(String),

    #[error("File already exists: {0}")]
    AlreadyExists(String),

    #[error("File watcher error: {0}")]
    Watch(String),

    #[error("Background task failed: {0}")]
    TaskJoin(String),

    #[error("Render error: {0}")]
    Render(#[from] mdlab_render::RenderError),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}
