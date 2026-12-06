---
title: MarkdownLab Feature Showcase
author: MarkdownLab Engineering
date: 2026-12-01
version: "0.1.0"
tags: [markdown, latex, gfm, mermaid, workspace]
---

# MarkdownLab Showcase

Welcome to **MarkdownLab** — a fast, offline-first Markdown workspace built with Rust (`comrak`), CodeMirror 6, KaTeX / MathJax / Native TeX, and Tauri v2.

## Typography & Inline Formatting

Write **bold text**, *italic text*, ***bold italic***, ~~strikethrough~~, `inline code`, and autolinks like https://commonmark.org or jump to [LaTeX Mathematics](#latex-mathematics).

You can include inline currency like $5 and $10 without accidentally triggering math mode, alongside footnotes[^1].

[^1]: Footnotes appear cleanly at the bottom with working back-references.

### Heading Level 3

#### Heading Level 4

## Tables & Task Lists

| Feature | Engine | Phase |
| :--- | :---: | ---: |
| CommonMark + GFM | `comrak` | Phase 1 |
| Project Tree, Tabs & Watcher | `walkdir` + `notify` | Phase 2 |
| Offline & Native LaTeX | KaTeX / MathJax / TeX SVG | Phase 3 |
| Highlighting, TOC, Callouts & Mermaid | `highlight.js` + `mermaid` | Phase 4 |

- [x] Open project folders and switch files with `Ctrl+P`
- [x] Live debounced preview with synced scrolling
- [x] Styled YAML front matter card and outline sidebar
- [ ] Custom themes & layout presets (Phase 5)
- [ ] Single & batch export (Phase 6)

## Fenced Code Blocks

```rust
use comrak::{markdown_to_html, Options};

pub fn render(input: &str) -> String {
    let options = Options::default();
    markdown_to_html(input, &options)
}
```

```typescript
export function greet(name: string): string {
  return `Welcome to MarkdownLab, ${name}!`;
}
```

## Blockquotes & Callouts

> A standard blockquote for citations, quotes, or side notes.

> [!NOTE]
> Useful context that highlights key concepts in the Outline sidebar and preview.

> [!TIP]
> Press `Ctrl+P` to fuzzy-jump across files or `Ctrl+,` to switch between KaTeX, MathJax, and native TeX.

> [!IMPORTANT]
> Custom macros defined in Settings apply across both KaTeX and native TeX rendering.

> [!WARNING]
> External edits on disk are detected automatically with a non-destructive reload prompt.

> [!CAUTION]
> Native TeX always runs inside an isolated temp sandbox with `-no-shell-escape`.

## LaTeX Mathematics

Inline math such as $E = mc^2$, $\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}$, and \(a^2 + b^2 = c^2\).

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

$$
\begin{align}
\mathcal{L}\{f(t)\} &= \int_0^\infty f(t) e^{-st}\,dt \\
\mathbf{A} &= \begin{pmatrix} 1 & \lambda \\ 0 & 1 \end{pmatrix}
\end{align}
$$

\[
f(x) = \begin{cases}
x^2 & \text{if } x \ge 0 \\
-x & \text{if } x < 0
\end{cases}
\]

## Mermaid Diagram

```mermaid
flowchart LR
    Editor[CodeMirror 6] -->|"150ms debounce"| Comrak[Rust comrak AST]
    Comrak -->|"HTML + TOC + FrontMatter"| Preview[Sanitized Preview]
    Preview --> Math[KaTeX / Native TeX]
    Preview --> Diagrams[Mermaid SVG]
```

## Images

Relative images resolve against the folder of this document. Absolute Windows paths, `file://` URLs, data URIs, and remote URLs are also supported, and file names containing `%` no longer break rendering.

![MarkdownLab icon](src-tauri/icons/128x128.png "Relative to this sample when opened from the repository")

<img src="src-tauri/icons/32x32.png" alt="Icon sized with a width attribute" width="32">

![Remote image](https://picsum.photos/seed/markdownlab/720/280 "Remote images can be disabled in Settings → Preview")
