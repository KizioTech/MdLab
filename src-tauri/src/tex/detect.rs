use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TexBinaryInfo {
    pub name: String,
    pub path: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TexDetectionResult {
    pub available: bool,
    pub distribution: String,
    pub preferred_engine: Option<String>,
    pub xelatex: Option<TexBinaryInfo>,
    pub pdflatex: Option<TexBinaryInfo>,
    pub latex: Option<TexBinaryInfo>,
    pub dvisvgm: Option<TexBinaryInfo>,
    pub searched_paths: Vec<String>,
}

/// Scans PATH and standard TeX Live / MiKTeX install folders for TeX engines and `dvisvgm`.
pub fn detect_tex_installation() -> TexDetectionResult {
    let search_dirs = collect_candidate_dirs();
    let searched_paths = search_dirs
        .iter()
        .map(|d| d.to_string_lossy().into_owned())
        .collect::<Vec<_>>();

    let xelatex = find_binary("xelatex", &search_dirs);
    let pdflatex = find_binary("pdflatex", &search_dirs);
    let latex = find_binary("latex", &search_dirs);
    let dvisvgm = find_binary("dvisvgm", &search_dirs);

    let preferred_engine = if dvisvgm.is_some() {
        if xelatex.is_some() {
            Some("xelatex".to_owned())
        } else if latex.is_some() {
            Some("latex".to_owned())
        } else if pdflatex.is_some() {
            Some("pdflatex".to_owned())
        } else {
            None
        }
    } else {
        None
    };

    let available = preferred_engine.is_some();
    let distribution = infer_distribution(
        xelatex
            .as_ref()
            .or(latex.as_ref())
            .or(pdflatex.as_ref())
            .or(dvisvgm.as_ref()),
    );

    TexDetectionResult {
        available,
        distribution,
        preferred_engine,
        xelatex,
        pdflatex,
        latex,
        dvisvgm,
        searched_paths,
    }
}

fn infer_distribution(bin: Option<&TexBinaryInfo>) -> String {
    let Some(info) = bin else {
        return "None".to_owned();
    };
    let haystack = format!(
        "{} {}",
        info.path.to_ascii_lowercase(),
        info.version
            .as_deref()
            .unwrap_or_default()
            .to_ascii_lowercase()
    );
    if haystack.contains("miktex") {
        "MiKTeX".to_owned()
    } else if haystack.contains("texlive") || haystack.contains("tex live") {
        "TeX Live".to_owned()
    } else if haystack.contains("tinytex") {
        "TinyTeX".to_owned()
    } else {
        "System TeX".to_owned()
    }
}

fn find_binary(name: &str, search_dirs: &[PathBuf]) -> Option<TexBinaryInfo> {
    let exe_name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };

    for dir in search_dirs {
        let candidate = dir.join(&exe_name);
        if candidate.is_file() {
            let version = probe_version(&candidate);
            return Some(TexBinaryInfo {
                name: name.to_owned(),
                path: candidate.to_string_lossy().into_owned(),
                version,
            });
        }
    }
    None
}

fn probe_version(path: &Path) -> Option<String> {
    let mut cmd = Command::new(path);
    cmd.arg("--version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let first_line = text.lines().next()?.trim();
    if first_line.is_empty() {
        None
    } else {
        Some(first_line.to_owned())
    }
}

fn collect_candidate_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut seen = HashSet::new();

    let mut push_if_dir = |p: PathBuf| {
        if p.is_dir() && seen.insert(p.clone()) {
            dirs.push(p);
        }
    };

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            push_if_dir(dir);
        }
    }

    #[cfg(windows)]
    {
        for year_root in [PathBuf::from(r"C:\texlive"), PathBuf::from(r"D:\texlive")] {
            if let Ok(entries) = std::fs::read_dir(&year_root) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    push_if_dir(p.join("bin").join("windows"));
                    push_if_dir(p.join("bin").join("win32"));
                }
            }
        }
        push_if_dir(PathBuf::from(r"C:\Program Files\MiKTeX\miktex\bin\x64"));
        push_if_dir(PathBuf::from(r"C:\Program Files (x86)\MiKTeX\miktex\bin"));
        push_if_dir(PathBuf::from(r"C:\miktex\miktex\bin\x64"));
        if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
            push_if_dir(
                PathBuf::from(local_app)
                    .join("Programs")
                    .join("MiKTeX")
                    .join("miktex")
                    .join("bin")
                    .join("x64"),
            );
        }
    }

    #[cfg(target_os = "macos")]
    {
        push_if_dir(PathBuf::from("/Library/TeX/texbin"));
        push_if_dir(PathBuf::from("/opt/homebrew/bin"));
        push_if_dir(PathBuf::from("/usr/local/bin"));
        if let Ok(entries) = std::fs::read_dir("/usr/local/texlive") {
            for entry in entries.flatten() {
                let bin_dir = entry.path().join("bin");
                if let Ok(arches) = std::fs::read_dir(bin_dir) {
                    for arch in arches.flatten() {
                        push_if_dir(arch.path());
                    }
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        push_if_dir(PathBuf::from("/usr/bin"));
        push_if_dir(PathBuf::from("/usr/local/bin"));
        if let Ok(entries) = std::fs::read_dir("/usr/local/texlive") {
            for entry in entries.flatten() {
                let bin_dir = entry.path().join("bin");
                if let Ok(arches) = std::fs::read_dir(bin_dir) {
                    for arch in arches.flatten() {
                        push_if_dir(arch.path());
                    }
                }
            }
        }
    }

    dirs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn infer_distribution_identifies_texlive_and_miktex() {
        let tl = TexBinaryInfo {
            name: "xelatex".to_owned(),
            path: r"C:\texlive\2025\bin\windows\xelatex.exe".to_owned(),
            version: None,
        };
        assert_eq!(infer_distribution(Some(&tl)), "TeX Live");

        let mk = TexBinaryInfo {
            name: "pdflatex".to_owned(),
            path: r"C:\Program Files\MiKTeX\miktex\bin\x64\pdflatex.exe".to_owned(),
            version: None,
        };
        assert_eq!(infer_distribution(Some(&mk)), "MiKTeX");
        assert_eq!(infer_distribution(None), "None");
    }
}
