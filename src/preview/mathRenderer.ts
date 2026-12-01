import katex from "katex";
import "katex/dist/katex.min.css";
import DOMPurify from "dompurify";
import { invoke } from "@tauri-apps/api/core";
import type {
  BuiltinMathEngine,
  MathEngineMode,
  TexDetectionResult,
  TexRenderItem,
  TexRenderOutput,
} from "../types";

export interface MathRenderConfig {
  mode: MathEngineMode;
  builtinEngine: BuiltinMathEngine;
  macros: string;
  preamble: string;
  texDetection: TexDetectionResult | null;
}

interface MathJaxRuntime {
  convert: (tex: string, display: boolean, macrosPrefix: string) => string;
}

let mathJaxPromise: Promise<MathJaxRuntime> | null = null;

async function loadMathJax(): Promise<MathJaxRuntime> {
  if (mathJaxPromise) {
    return mathJaxPromise;
  }
  mathJaxPromise = (async () => {
    const [
      { mathjax },
      { TeX },
      { SVG },
      { liteAdaptor },
      { RegisterHTMLHandler },
      { AllPackages },
    ] = await Promise.all([
      import("mathjax-full/js/mathjax.js"),
      import("mathjax-full/js/input/tex.js"),
      import("mathjax-full/js/output/svg.js"),
      import("mathjax-full/js/adaptors/liteAdaptor.js"),
      import("mathjax-full/js/handlers/html.js"),
      import("mathjax-full/js/input/tex/AllPackages.js"),
    ]);

    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const tex = new TeX({ packages: AllPackages });
    const svg = new SVG({ fontCache: "none" });
    const doc = mathjax.document("", { InputJax: tex, OutputJax: svg });

    return {
      convert(expr: string, display: boolean, macrosPrefix: string): string {
        const fullExpr = macrosPrefix ? `${macrosPrefix}\n${expr}` : expr;
        const node = doc.convert(fullExpr, { display });
        return adaptor.outerHTML(node);
      },
    };
  })();

  return mathJaxPromise;
}

/**
 * Parses simple `\newcommand{\name}{body}`, `\renewcommand`, and `\def\name{body}` lines
 * into a KaTeX macros dictionary so custom project macros work in built-in mode too.
 */
export function parseMacrosForKatex(macrosSource: string): Record<string, string> {
  const macros: Record<string, string> = {};
  if (!macrosSource.trim()) {
    return macros;
  }

  const newCmdRegex = /\\(?:re)?newcommand\*?\s*\{\s*(\\[A-Za-z@]+)\s*\}\s*(?:\[\d+\])?\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = newCmdRegex.exec(macrosSource)) !== null) {
    macros[match[1]] = match[2];
  }

  const defRegex = /\\def\s*(\\[A-Za-z@]+)\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
  while ((match = defRegex.exec(macrosSource)) !== null) {
    macros[match[1]] = match[2];
  }

  return macros;
}

function renderInlineError(el: HTMLElement, message: string, tex: string): void {
  el.innerHTML = "";
  const box = document.createElement("span");
  box.className = "math-error-box";
  box.title = tex;
  box.textContent = `Math error: ${message}`;
  el.appendChild(box);
}

function renderWithKatex(
  el: HTMLElement,
  tex: string,
  displayMode: boolean,
  macros: Record<string, string>,
): void {
  try {
    const html = katex.renderToString(tex, {
      displayMode,
      throwOnError: true,
      strict: "ignore",
      trust: false,
      macros: { ...macros },
    });
    el.innerHTML = html;
  } catch (err) {
    renderInlineError(el, err instanceof Error ? err.message : String(err), tex);
  }
}

async function renderWithBuiltin(
  elements: HTMLElement[],
  config: MathRenderConfig,
  katexMacros: Record<string, string>,
): Promise<void> {
  if (config.builtinEngine === "mathjax") {
    try {
      const mj = await loadMathJax();
      for (const el of elements) {
        const tex = el.dataset.mathTex ?? "";
        const display = el.dataset.mathDisplay === "display";
        try {
          const outHtml = mj.convert(tex, display, config.macros);
          el.innerHTML = DOMPurify.sanitize(outHtml, {
            USE_PROFILES: { html: true, svg: true, svgFilters: true },
          });
        } catch (err) {
          renderInlineError(el, err instanceof Error ? err.message : String(err), tex);
        }
      }
      return;
    } catch (err) {
      // If MathJax failed to initialize, fall through to KaTeX with warning.
      console.warn("MathJax load failed, falling back to KaTeX:", err);
    }
  }

  for (const el of elements) {
    const tex = el.dataset.mathTex ?? "";
    const display = el.dataset.mathDisplay === "display";
    renderWithKatex(el, tex, display, katexMacros);
  }
}

/**
 * Post-processes `.mdlab-math` placeholders inside a rendered preview root using
 * Built-in (KaTeX/MathJax), Native TeX (cached SVGs), or Auto mode.
 */
export async function renderMathInContainer(
  container: HTMLElement,
  config: MathRenderConfig,
  isStale: () => boolean,
): Promise<void> {
  const mathEls = Array.from(container.querySelectorAll<HTMLElement>(".mdlab-math"));
  if (mathEls.length === 0) {
    return;
  }

  const katexMacros = parseMacrosForKatex(config.macros);
  const canTryNative =
    (config.mode === "native" || config.mode === "auto") &&
    Boolean(config.texDetection?.available);

  if (!canTryNative) {
    if (config.mode === "native" && !config.texDetection?.available) {
      for (const el of mathEls) {
        renderInlineError(
          el,
          "Native TeX selected, but no TeX engine + dvisvgm was detected.",
          el.dataset.mathTex ?? "",
        );
      }
      return;
    }
    await renderWithBuiltin(mathEls, config, katexMacros);
    return;
  }

  const items: TexRenderItem[] = mathEls.map((el, idx) => ({
    id: el.dataset.mathId ?? String(idx),
    tex: el.dataset.mathTex ?? "",
    display: el.dataset.mathDisplay === "display",
  }));

  let nativeResults: TexRenderOutput[];
  try {
    nativeResults = await invoke<TexRenderOutput[]>("render_tex_expressions", {
      items,
      macros: config.macros,
      preamble: config.preamble,
    });
  } catch (err) {
    if (isStale()) {
      return;
    }
    if (config.mode === "auto") {
      await renderWithBuiltin(mathEls, config, katexMacros);
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      for (const el of mathEls) {
        renderInlineError(el, msg, el.dataset.mathTex ?? "");
      }
    }
    return;
  }

  if (isStale()) {
    return;
  }

  const byId = new Map<string, TexRenderOutput>();
  for (const res of nativeResults) {
    byId.set(res.id, res);
  }

  const fallbackEls: HTMLElement[] = [];

  mathEls.forEach((el, idx) => {
    const id = el.dataset.mathId ?? String(idx);
    const out = byId.get(id);
    if (out && out.svg) {
      const wrapper = document.createElement("span");
      wrapper.className = "mdlab-tex-svg";
      wrapper.innerHTML = DOMPurify.sanitize(out.svg, {
        USE_PROFILES: { svg: true, svgFilters: true },
      });
      el.innerHTML = "";
      el.appendChild(wrapper);
    } else if (config.mode === "auto") {
      fallbackEls.push(el);
    } else {
      renderInlineError(
        el,
        out?.error ?? "Native TeX rendering failed.",
        el.dataset.mathTex ?? "",
      );
    }
  });

  if (fallbackEls.length > 0 && !isStale()) {
    await renderWithBuiltin(fallbackEls, config, katexMacros);
  }
}
