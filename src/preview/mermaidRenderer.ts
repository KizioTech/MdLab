import DOMPurify from "dompurify";

let mermaidSeq = 0;

function isDarkThemeActive(): boolean {
  const explicit = document.documentElement.dataset.themeMode;
  if (explicit === "dark") {
    return true;
  }
  if (explicit === "light") {
    return false;
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

/**
 * Lazy-loads Mermaid only when `mermaid` fenced code blocks exist in the rendered document.
 */
export async function renderMermaidDiagrams(
  container: HTMLElement,
  isStale: () => boolean,
): Promise<void> {
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(
      'pre[lang="mermaid"] > code, pre > code.language-mermaid',
    ),
  );
  if (candidates.length === 0) {
    return;
  }

  const { default: mermaid } = await import("mermaid");
  if (isStale()) {
    return;
  }

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: isDarkThemeActive() ? "dark" : "default",
  });

  for (const codeEl of candidates) {
    if (isStale()) {
      return;
    }
    const pre = codeEl.closest("pre");
    if (!pre) {
      continue;
    }

    const definition = (codeEl.textContent ?? "").trim();
    const box = document.createElement("div");
    box.className = "mdlab-mermaid";
    const sourcepos = pre.getAttribute("data-sourcepos");
    if (sourcepos) {
      box.setAttribute("data-sourcepos", sourcepos);
    }

    if (!definition) {
      box.innerHTML = '<div class="render-error-box">Empty Mermaid diagram.</div>';
      pre.replaceWith(box);
      continue;
    }

    try {
      const renderId = `mdlab-mermaid-${++mermaidSeq}`;
      const { svg } = await mermaid.render(renderId, definition);
      if (isStale()) {
        return;
      }
      box.innerHTML = DOMPurify.sanitize(svg, {
        USE_PROFILES: { svg: true, svgFilters: true, html: true },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errBox = document.createElement("div");
      errBox.className = "render-error-box";
      errBox.textContent = `Mermaid syntax error: ${msg}`;
      box.appendChild(errBox);
    }

    pre.replaceWith(box);
  }
}
