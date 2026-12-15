# Credits & Acknowledgements

**MarkdownLab** is designed and maintained by **KizioTech - Josophat Makawa** and powered by the following open-source projects:

## Core Runtime & Backend (Rust)

| Library | Purpose | Licence |
| :--- | :--- | :--- |
| [Tauri v2](https://v2.tauri.app/) | Cross-platform desktop shell and native system integration | MIT / Apache-2.0 |
| [comrak](https://github.com/kivikakk/comrak) | CommonMark + GitHub Flavored Markdown parser and AST renderer | BSD-2-Clause |
| [tokio](https://tokio.rs/) | Asynchronous runtime and background task execution | MIT |
| [walkdir](https://github.com/BurntSushi/walkdir) | Fast recursive directory traversal | Unlicense / MIT |
| [notify](https://github.com/notify-rs/notify) | Cross-platform filesystem event watcher | CC0-1.0 |
| [serde](https://serde.rs/) & [serde_json](https://github.com/serde-rs/json) | Serialization framework | MIT / Apache-2.0 |
| [yaml_serde](https://github.com/dtolnay/serde-yaml) / YAML & [jsonschema](https://github.com/Stranger6667/jsonschema) | Typed front matter, structured block parsing, and JSON Schema validation | MIT / Apache-2.0 |
| [thiserror](https://github.com/dtolnay/thiserror) | Ergonomic error derivation | MIT / Apache-2.0 |
| [sha2](https://github.com/RustCrypto/hashes) | SHA-256 content hashing for native TeX SVG caching | MIT / Apache-2.0 |
| [dirs](https://github.com/dirs-dev/dirs-rs) | OS config and cache directory discovery | MIT / Apache-2.0 |

## Editor, Math, Diagrams & Sanitization (TypeScript / Frontend)

| Library | Purpose | Licence |
| :--- | :--- | :--- |
| [CodeMirror 6](https://codemirror.net/) | Extensible code editor (`@codemirror/state`, `view`, `lang-markdown`, `search`, `commands`) | MIT |
| [KaTeX](https://katex.org/) | Fast offline LaTeX math typesetting with bundled fonts | MIT |
| [MathJax 3](https://www.mathjax.org/) | Extended LaTeX SVG math typesetting (`mathjax-full`) | Apache-2.0 |
| [Mermaid](https://mermaid.js.org/) | Diagrams and flowcharts from Markdown code fences | MIT |
| [highlight.js](https://highlightjs.org/) | Syntax highlighting for fenced code blocks | BSD-3-Clause |
| [DOMPurify](https://github.com/cure53/DOMPurify) | HTML and SVG sanitization | MPL-2.0 / Apache-2.0 |

## Optional External Tools Supported

| Tool | Purpose |
| :--- | :--- |
| [TeX Live](https://www.tug.org/texlive/), [MiKTeX](https://miktex.org/), & [dvisvgm](https://dvisvgm.de/) | Native LaTeX-to-SVG math compilation |
| [Pandoc](https://pandoc.org/) | DOCX and PDF document conversion |
