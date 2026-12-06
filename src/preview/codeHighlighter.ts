import hljs from "highlight.js";

/** Returns the bundled highlight.js language identifiers plus MarkdownLab fence aliases. */
export function getSupportedCodeLanguages(): string[] {
  const combined = new Set<string>(["text", "mermaid", "latex", ...hljs.listLanguages()]);
  return Array.from(combined).sort((a, b) => a.localeCompare(b));
}

/**
 * Applies highlight.js syntax highlighting to fenced code blocks (skipping `mermaid`),
 * and adds a language label + Copy button header to each block.
 */
export function highlightCodeBlocks(container: HTMLElement): void {
  const preBlocks = Array.from(container.querySelectorAll<HTMLPreElement>("pre"));

  for (const pre of preBlocks) {
    const code = pre.querySelector("code");
    if (!code) {
      continue;
    }

    const langFromPre = pre.getAttribute("lang") ?? "";
    const langFromClass = Array.from(code.classList)
      .find((c) => c.startsWith("language-"))
      ?.slice("language-".length) ?? "";
    const lang = (langFromPre || langFromClass).trim().toLowerCase();

    if (lang === "mermaid") {
      continue;
    }

    if (lang && hljs.getLanguage(lang)) {
      const result = hljs.highlight(code.textContent ?? "", {
        language: lang,
        ignoreIllegals: true,
      });
      code.innerHTML = result.value;
      code.classList.add("hljs");
    } else if ((code.textContent ?? "").trim().length > 0) {
      const auto = hljs.highlightAuto(code.textContent ?? "");
      if (auto.relevance > 2) {
        code.innerHTML = auto.value;
        code.classList.add("hljs");
      }
    }

    if (pre.parentElement?.classList.contains("code-block-shell")) {
      continue;
    }

    const shell = document.createElement("div");
    shell.className = "code-block-shell";
    const sourcepos = pre.getAttribute("data-sourcepos");
    if (sourcepos) {
      shell.setAttribute("data-sourcepos", sourcepos);
    }

    const header = document.createElement("div");
    header.className = "code-block-header";

    const langBadge = document.createElement("span");
    langBadge.className = "code-lang-badge";
    langBadge.textContent = lang || "text";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "code-copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      const raw = code.textContent ?? "";
      try {
        await navigator.clipboard.writeText(raw);
        copyBtn.textContent = "Copied";
        window.setTimeout(() => {
          copyBtn.textContent = "Copy";
        }, 1400);
      } catch {
        copyBtn.textContent = "Failed";
      }
    });

    header.appendChild(langBadge);
    header.appendChild(copyBtn);

    pre.replaceWith(shell);
    shell.appendChild(header);
    shell.appendChild(pre);
  }
}
