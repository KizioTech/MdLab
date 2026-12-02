# MarkdownLab

A fast, offline-first, cross-platform desktop Markdown workspace built with **Tauri v2**, **Rust** (`comrak`, `walkdir`, `notify`, `tokio`), **TypeScript**, **Vite**, and **CodeMirror 6**.

Open a folder as a project, edit with a live preview, write LaTeX math and Mermaid diagrams, and export to HTML, PDF, or DOCX, all without an internet connection.

---

## Screenshots

| Split View — Dracula Theme | Split View — Sepia Paper Theme |
| :---: | :---: |
| ![Split Mode in Dracula Theme](screenshots/Screenshot%202026-12-01%20222440.png) | ![Split Mode in Sepia Paper Theme](screenshots/Screenshot%202026-12-01%20222502.png) |

| Code Mode — Developer Layout | Preview Mode — KaTeX Math Rendering |
| :---: | :---: |
| ![Code Mode in Developer Layout](screenshots/Screenshot%202026-12-01%20222236.png) | ![Preview Mode with KaTeX Math Rendering](screenshots/Screenshot%202026-12-01%20222313.png) |

| Theme Switcher (8 Themes + System Auto) | Real-World Math Document |
| :---: | :---: |
| ![Theme Switcher Dropdown](screenshots/Screenshot%202026-12-01%20222945.png) | ![Math document with KaTeX rendering](https://github.com/user-attachments/assets/9c72338c-fa66-43ea-8672-9f212a8fe327) |

---

## Download

Grab the latest installer for your platform from the [Releases page](https://github.com/KizioTech/MdLab/releases/latest):

| Platform | Installer |
| :--- | :--- |
| **Windows** | `.msi` or `.exe` (NSIS) |
| **macOS** | `.dmg` |
| **Linux** | `.AppImage` or `.deb` |

MarkdownLab works fully on its own. Two optional tools unlock extra features:

- **Pandoc** for DOCX export and Pandoc-based PDF export (built-in Print-to-PDF works without it).
- **TeX Live** or **MiKTeX** (with `dvisvgm`) for Native TeX math rendering.

---

## Features

- **Project Workspace & Multi-Tab Editing:**
  - Open any folder as a project; collapsible, lazily-expanded file tree for `.md`, `.markdown`, and `.mdx` files (tested on 2,000-file trees).
  - Multi-tab bar preserving per-tab CodeMirror undo history, cursor position, and preview scroll offset.
  - Fuzzy Quick Switcher (`Ctrl/Cmd+P`), recent projects switcher, session restore per project, atomic temp-file-and-rename saves, optional AutoSave, and external file-change reload prompts.
- **View Modes & Formatting Ribbon:**
  - **Code**, **Split** (vertical or horizontal), and **Preview** modes with `data-sourcepos` bidirectional synced scrolling and adaptive live debounce.
  - WordCraft/PdfCraft-inspired two-row top header, rounded document tabs, and grouped Markdown formatting toolbar.
- **Faithful Offline Markdown Rendering:**
  - CommonMark + GitHub Flavored Markdown (`comrak`): tables, task lists, strikethrough, autolinks, footnotes.
  - Styled YAML front matter metadata card, clickable Outline / Table of Contents sidebar, GitHub-style callouts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`, `[!INFO]`), relative image/link resolution, syntax-highlighted code blocks (`highlight.js` + Copy button), and lazy-loaded **Mermaid** diagrams.
  - Bundled [sample.md](sample.md) showcasing every supported feature.
- **Offline & Native LaTeX Math:**
  - Supports `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, and environments such as `align`, `matrix`, and `cases`.
  - Three render modes in Settings (`Ctrl+,`): **Built-in** (bundled KaTeX or lazy MathJax 3), **Native TeX** (auto-detected `xelatex`/`latex`/`pdflatex` + `dvisvgm` with sandboxed `-no-shell-escape` execution and SHA-256 SVG cache), and **Auto** (per-expression fallback).
  - Project-scoped and global custom LaTeX macros and preamble snippets.
- **Themes & Layout Presets:**
  - 8 themes (**Daylight**, **Midnight**, **Solarized Light**, **Solarized Dark**, **Dracula**, **Nord**, **Sepia Paper**, **High Contrast**) plus **System (Auto)** OS preference tracking.
  - Custom typography (font family, sizes, line height, content width), per-theme heading/callout/code color overrides, and **Developer**, **Writer**, **Reader**, and **Dashboard** layout presets.
- **Export Studio (`Ctrl/Cmd+E`):**
  - Single-file export to **Standalone HTML**, **PDF** (`pandoc` or built-in Print-to-PDF), **DOCX** (`pandoc`), and **Plain Markdown (front matter stripped)**.
  - **Batch export** preserving relative folder structure with live progress bar and summary (`Succeeded`, `Skipped`, `Failed`).
  - **Merge** files in custom order with generated TOC, and **Split** a document at `H1` or `H2`.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl/Cmd + N` | New blank tab |
| `Ctrl/Cmd + O` | Open file(s) |
| `Ctrl/Cmd + Shift + O` | Open folder as project |
| `Ctrl/Cmd + S` | Save current tab |
| `Ctrl/Cmd + Shift + S` | Save As |
| `Ctrl/Cmd + W` | Close current tab |
| `Ctrl/Cmd + Tab` / `Shift+Tab` | Cycle open tabs |
| `Ctrl/Cmd + P` | Quick file switcher (fuzzy search) |
| `Ctrl/Cmd + F` | Find & Replace in editor |
| `Ctrl/Cmd + 1` / `2` / `3` | Switch to Code / Split / Preview mode |
| `Ctrl/Cmd + \` | Cycle view mode |
| `Ctrl/Cmd + B` | Toggle Project File Tree sidebar |
| `Ctrl/Cmd + Shift + L` | Toggle Outline (TOC) sidebar |
| `Ctrl/Cmd + E` | Open Export Studio |
| `Ctrl/Cmd + ,` | Open Settings (Themes, Layout & LaTeX) |

---

## Building from Source

```bash
git clone https://github.com/KizioTech/MdLab.git
cd MdLab
npm install
npx tauri dev
```

### Prerequisites (All Platforms)
- **Rust** (stable, `rustc >= 1.80`) + `cargo`
- **Node.js** (`>= 20`) + `npm`
- Optional runtime tools: **TeX Live** or **MiKTeX** (with `dvisvgm`) for native TeX SVG math, and **Pandoc** for DOCX/PDF exports.

### Windows
- Requires **Microsoft Edge WebView2** (pre-installed on Windows 10/11) and **MSVC Build Tools** (C++ workload).
- Run in development:
  ```powershell
  npm install
  npx tauri dev
  ```
- Build release binary or `.msi` / `.exe` installers:
  ```powershell
  ./scripts/build-release.ps1
  ```

### macOS
- Requires **Xcode Command Line Tools** (`xcode-select --install`).
- Run in development or build `.dmg` / `.app`:
  ```bash
  npm install
  npx tauri dev
  # Release DMG:
  ./scripts/build-release.sh
  ```

### Linux (Ubuntu / Debian / Fedora)
- Install Tauri system dependencies (e.g. Debian/Ubuntu):
  ```bash
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
    libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```
- Run in development or build `.AppImage` / `.deb`:
  ```bash
  npm install
  npx tauri dev
  # Release AppImage / deb:
  ./scripts/build-release.sh
  ```

---

## Testing & Quality Checks

```bash
# Frontend typecheck & bundle
npm run build

# Rust format, lint, unit tests, and sample.md golden-file tests
cd src-tauri
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

To intentionally update the golden HTML snapshot after changing Markdown rendering output:
```powershell
cd src-tauri
$env:UPDATE_GOLDEN = "1"; cargo test --test golden_sample; Remove-Item Env:UPDATE_GOLDEN
```

---

## App Info, Release Notes & Credits

- **Version:** `v0.1.0` (see [CHANGELOG.md](CHANGELOG.md))
- **Publisher / Author:** KizioTech - Josophat Makawa
- **License:** [MIT](LICENSE)
- **Credits & Attributions:** See [CREDITS.md](CREDITS.md) or click the **Info (`ℹ`)** button in the app header to view Release Notes and Open-Source Credits inside MarkdownLab.
