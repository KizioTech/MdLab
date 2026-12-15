---
title: "Structured Document"
date: 2026-12-01
tags: [rust, tauri, markdown]
authors:
  - Alice
  - Bob
---

# Structured Document

A GFM table:

| Feature | Engine | Phase |
|:--------|:------:|------:|
| CommonMark | `comrak` | 1 |
| Maths | KaTeX | 2 |

Task list:

- [x] Tables
- [ ] Custom blocks

A footnote reference.[^note]

> A regular blockquote with a nested list.
>
> 1. One
> 2. Two

Raw HTML is allowed:

<details>
<summary>More</summary>

Hidden **Markdown** is not parsed here.

</details>

<div class="custom-box">Raw block content.</div>

An inline <span class="badge">badge</span> element.

[^note]: Footnote text with $e^{i\pi} + 1 = 0$.
