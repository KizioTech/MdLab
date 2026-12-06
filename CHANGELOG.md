# Release Notes & Changelog

## v0.2.0 — 2026-12-06

Major workflow, UI, image-handling, and packaging upgrade for **MarkdownLab**.

### Highlights
- **Two-Pane Preferences & Dedicated App Info:** Split Settings into a searchable two-pane window (`Appearance`, `Editor`, `Preview`, `Math & LaTeX`, `Files`, `Export`, `Shortcuts`) with live preview and per-section reset, and added a standalone **About MarkdownLab** modal (`Overview`, scrollable **What's New** collapsible cards, table-formatted **Credits**, and **System** diagnostics + settings folder shortcut).
- **Visual Toolbar Dialogs & Writer Table Editing:** Replaced static snippet pastes with interactive dialogs (`Table`, `Link` with project/heading validation, `Image` with asset-folder copying & thumbnails, `Code` with full `highlight.js` language search, and `Math` with live KaTeX preview), fixed mid-line block insertion, kept the toolbar available in Preview mode, and added in-place preview table editing for **Writer** layout (`+ Row`, `+ Column`, `Tab`/`Enter`/`Escape`, single-step undo).
- **Reliable Images & Portable HTML Export:** Enabled remote HTTPS/HTTP images with a **Load remote images** privacy toggle in Settings -> Preview, fixed Windows/POSIX/`file://` paths and `%` filenames, added alt-text fallbacks with offline-recovery retry, tightened `assetProtocol.scope` with runtime directory grants, and inlined local images in standalone HTML exports.
- **Seamless Windows Upgrades:** Updated the NSIS installer configuration so installing a new release updates existing installations in-place without triggering an uninstall of the prior version.

## v0.1.0 — 2026-12-01

Initial release of **MarkdownLab**, an offline-first, cross-platform desktop Markdown workspace built with Rust and Tauri v2.

### Highlights
- **Workspace & Multi-Tab Editing:** Open folders as projects with a lazily expanded Markdown tree (`.md`, `.markdown`, `.mdx`), multi-tab editing with per-tab undo/cursor/scroll state, fuzzy Quick Switcher (`Ctrl/Cmd+P`), recent projects & session restore, atomic temp-file saves, optional AutoSave, and external disk-change reload prompts.
- **View Modes & Formatting Ribbon:** Code, Split (vertical/horizontal), and Preview modes with `data-sourcepos` bidirectional synced scrolling, a two-row top command bar, rounded document tabs, and a grouped Markdown formatting toolbar.
- **Faithful Markdown Rendering:** CommonMark + GFM (`comrak`) supporting tables, task lists, strikethrough, autolinks, footnotes, YAML front matter metadata cards, clickable Outline (TOC) sidebar, GitHub-style callouts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`, `[!INFO]`), relative images/links, `highlight.js` syntax highlighting with Copy buttons, and lazy-loaded Mermaid diagrams.
- **Offline & Native LaTeX Math:** Inline `$...$` / `\(...\)` and display `$$...$$` / `\[...\]` with `align`, `matrix`, and `cases` support. Choose between **Built-in** (bundled KaTeX or lazy MathJax 3), **Native TeX** (auto-detected `xelatex` / `latex` / `pdflatex` + `dvisvgm` running in a `-no-shell-escape` sandbox with SHA-256 SVG caching), or **Auto** per-expression fallback, plus project/global macros & preambles.
- **Themes & Layout Presets:** 8 distinct color themes (**Daylight**, **Midnight**, **Solarized Light**, **Solarized Dark**, **Dracula**, **Nord**, **Sepia Paper**, **High Contrast**) + **System (Auto)** OS preference tracking, configurable typography and per-theme color overrides, and **Developer**, **Writer**, **Reader**, and **Dashboard** layout presets.
- **Export Studio:** Single-file export to Standalone HTML, PDF (`pandoc` or built-in Print-to-PDF), DOCX (`pandoc`), and Plain Markdown (front matter stripped); folder-preserving Batch Export with live progress; Merge with generated TOC; and H1/H2 Split.
- **Hardening & Packaging:** Streaming dashboard summarization, adaptive debounce for 5 MB+ documents, 2,000-file project support, 24 automated Rust unit and golden-file tests, and Windows/macOS/Linux release installer scripts.
