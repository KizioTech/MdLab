pub mod dashboard;
pub mod project_config;
pub mod settings;
pub mod tree;
pub mod watcher;

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tokio::fs;
use tokio::io::AsyncWriteExt;

use crate::error::AppError;

/// Payload returned when reading or saving a Markdown file.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileData {
    pub path: String,
    pub name: String,
    pub content: String,
    pub modified_ms: Option<u64>,
}

fn file_name_from_path(path: &Path) -> String {
    path.file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled.md")
        .to_owned()
}

fn modified_millis(meta: &std::fs::Metadata) -> Option<u64> {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

/// Reads a UTF-8 text file from disk asynchronously.
pub async fn read_file_content(path_str: &str) -> Result<FileData, AppError> {
    let path = PathBuf::from(path_str);
    if path_str.trim().is_empty() {
        return Err(AppError::InvalidPath("Empty file path".to_owned()));
    }

    let content = fs::read_to_string(&path).await?;
    let meta = fs::metadata(&path).await?;

    Ok(FileData {
        path: path.to_string_lossy().into_owned(),
        name: file_name_from_path(&path),
        content,
        modified_ms: modified_millis(&meta),
    })
}

/// Creates a brand new Markdown file on disk, failing if it already exists.
pub async fn create_new_file(path_str: &str, content: &str) -> Result<FileData, AppError> {
    let path = PathBuf::from(path_str);
    if fs::try_exists(&path).await? {
        return Err(AppError::AlreadyExists(path_str.to_owned()));
    }
    write_file_atomic(path_str, content).await
}

/// Performs an atomic write: writes to a temporary sibling file, flushes, and renames over target.
pub async fn write_file_atomic(path_str: &str, content: &str) -> Result<FileData, AppError> {
    let path = PathBuf::from(path_str);
    let parent = path.parent().ok_or_else(|| {
        AppError::InvalidPath(format!("Path has no parent directory: {path_str}"))
    })?;

    if !parent.as_os_str().is_empty() {
        fs::create_dir_all(parent).await?;
    }

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let file_name = file_name_from_path(&path);
    let temp_path = parent.join(format!(".{file_name}.{stamp}.tmp"));

    let mut temp_file = fs::File::create(&temp_path).await?;
    if let Err(err) = temp_file.write_all(content.as_bytes()).await {
        let _ = fs::remove_file(&temp_path).await;
        return Err(AppError::Io(err));
    }
    if let Err(err) = temp_file.sync_all().await {
        let _ = fs::remove_file(&temp_path).await;
        return Err(AppError::Io(err));
    }
    drop(temp_file);

    if let Err(err) = fs::rename(&temp_path, &path).await {
        let _ = fs::remove_file(&temp_path).await;
        return Err(AppError::Io(err));
    }

    let meta = fs::metadata(&path).await?;
    Ok(FileData {
        path: path.to_string_lossy().into_owned(),
        name: file_name,
        content: content.to_owned(),
        modified_ms: modified_millis(&meta),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn atomic_write_and_read_roundtrip() {
        let dir = std::env::temp_dir().join("markdownlab_test_atomic");
        let _ = fs::remove_dir_all(&dir).await;
        let target = dir.join("note.md");
        let target_str = target.to_string_lossy().into_owned();

        let saved = write_file_atomic(&target_str, "# Hello\nWorld")
            .await
            .expect("atomic write should succeed");
        assert_eq!(saved.name, "note.md");

        let read_back = read_file_content(&target_str)
            .await
            .expect("read back should succeed");
        assert_eq!(read_back.content, "# Hello\nWorld");

        let _ = fs::remove_dir_all(&dir).await;
    }
}
