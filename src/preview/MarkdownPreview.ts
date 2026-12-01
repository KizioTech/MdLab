import DOMPurify from "dompurify";
import { convertFileSrc } from "@tauri-apps/api/core";
import { renderMathInContainer, type MathRenderConfig } from "./mathRenderer";
import { highlightCodeBlocks } from "./codeHighlighter";
import { renderMermaidDiagrams } from "./mermaidRenderer";

export interface PreviewCallbacks {
  onOpenRelativeFile: (absPath: string) => void;
}

interface SourcePosAnchor {
  line: number;
  offsetTop: number;
}

function isExternalOrDataUrl(url: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url.trim());
}

function resolveRelativePath(baseDir: string, relUrl: string): string {
  const cleanRel = decodeURIComponent(relUrl.split(/[?#]/)[0] ?? "");
  const isWindows = baseDir.includes("\\") || /^[A-Za-z]:/.test(baseDir);
  const sep = isWindows ? "\\" : "/";

  const baseParts = baseDir.replace(/[\\/]+$/, "").split(/[\\/]/);
  const relParts = cleanRel.split(/[\\/]/);

  const stack: string[] = [];
  for (const part of baseParts) {
    if (part !== "") {
      stack.push(part);
    }
  }

  const rootPrefix = !isWindows && baseDir.startsWith("/") ? "/" : "";

  for (const seg of relParts) {
    if (!seg || seg === ".") {
      continue;
    }
    if (seg === "..") {
      if (stack.length > (isWindows ? 1 : 0)) {
        stack.pop();
      }
    } else {
      stack.push(seg);
    }
  }

  return `${rootPrefix}${stack.join(sep)}`;
}

function parseStartLine(sourcepos: string | null): number | null {
  if (!sourcepos) {
    return null;
  }
  const colonIdx = sourcepos.indexOf(":");
  if (colonIdx <= 0) {
    return null;
  }
  const line = Number.parseInt(sourcepos.slice(0, colonIdx), 10);
  return Number.isFinite(line) ? line : null;
}

/**
 * Renders sanitized Markdown HTML with syntax highlighting, math, Mermaid diagrams,
 * relative images/links, anchor scrolling, and `data-sourcepos` scroll mapping.
 */
export class MarkdownPreview {
  private readonly container: HTMLElement;
  private readonly article: HTMLElement;
  private readonly callbacks: PreviewCallbacks;
  private renderSeq = 0;
  private currentBaseDir: string | null = null;
  private cachedAnchors: SourcePosAnchor[] | null = null;

  constructor(parent: HTMLElement, callbacks: PreviewCallbacks) {
    this.callbacks = callbacks;

    this.container = document.createElement("div");
    this.container.className = "preview-scroller";

    this.article = document.createElement("article");
    this.article.className = "markdown-body";
    this.container.appendChild(this.article);

    parent.appendChild(this.container);

    this.article.addEventListener("click", (e) => this.handleLinkClick(e));
    window.addEventListener("resize", () => {
      this.cachedAnchors = null;
    });
  }

  async updateHtml(
    rawHtml: string,
    mathConfig: MathRenderConfig,
    baseDir: string | null,
    preserveScroll = true,
  ): Promise<void> {
    const seq = ++this.renderSeq;
    const previousScrollTop = this.container.scrollTop;
    this.currentBaseDir = baseDir;
    this.cachedAnchors = null;

    const cleanHtml = DOMPurify.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      ADD_ATTR: [
        "target",
        "lang",
        "data-sourcepos",
        "data-math-id",
        "data-math-display",
        "data-math-tex",
      ],
    });
    this.article.innerHTML = cleanHtml;

    this.resolveRelativeImages(baseDir);
    highlightCodeBlocks(this.article);

    await Promise.all([
      renderMathInContainer(this.article, mathConfig, () => seq !== this.renderSeq),
      renderMermaidDiagrams(this.article, () => seq !== this.renderSeq),
    ]);

    if (seq === this.renderSeq) {
      this.cachedAnchors = null;
      if (preserveScroll) {
        this.container.scrollTop = previousScrollTop;
      }
    }
  }

  private resolveRelativeImages(baseDir: string | null): void {
    const imgs = this.article.querySelectorAll<HTMLImageElement>("img");
    for (const img of imgs) {
      const rawSrc = img.getAttribute("src");
      if (!rawSrc) {
        continue;
      }
      if (!isExternalOrDataUrl(rawSrc) && baseDir) {
        const absPath = resolveRelativePath(baseDir, rawSrc);
        img.src = convertFileSrc(absPath);
      }
      img.loading = "lazy";
    }
  }

  private handleLinkClick(e: MouseEvent): void {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest("a");
    if (!anchor) {
      return;
    }
    const href = anchor.getAttribute("href");
    if (!href) {
      return;
    }

    e.preventDefault();

    if (href.startsWith("#")) {
      this.scrollToAnchor(href.slice(1));
      return;
    }

    if (/^https?:\/\//i.test(href)) {
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }

    if (!isExternalOrDataUrl(href) && this.currentBaseDir) {
      const [filePart, hashPart] = href.split("#");
      if (filePart && /\.(md|markdown|mdx)$/i.test(filePart)) {
        const absPath = resolveRelativePath(this.currentBaseDir, filePart);
        this.callbacks.onOpenRelativeFile(absPath);
      } else if (!filePart && hashPart) {
        this.scrollToAnchor(hashPart);
      }
    }
  }

  scrollToAnchor(id: string): void {
    if (!id) {
      return;
    }
    const decoded = decodeURIComponent(id);
    const byExact =
      this.article.querySelector<HTMLElement>(`[id="${CSS.escape(decoded)}"]`) ??
      this.article.querySelector<HTMLElement>(`[id="${CSS.escape(`user-content-${decoded}`)}"]`);

    if (!byExact) {
      return;
    }
    const heading = byExact.closest("h1, h2, h3, h4, h5, h6") ?? byExact;
    heading.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  getScrollContainer(): HTMLElement {
    return this.container;
  }

  getScrollTop(): number {
    return this.container.scrollTop;
  }

  getRenderedHtml(): string {
    return this.article.innerHTML;
  }

  setScrollTop(scrollTop: number): void {
    this.container.scrollTop = scrollTop;
  }

  private collectAnchors(): SourcePosAnchor[] {
    if (this.cachedAnchors) {
      return this.cachedAnchors;
    }
    const containerRect = this.container.getBoundingClientRect();
    const scrollTop = this.container.scrollTop;
    const els = this.article.querySelectorAll<HTMLElement>("[data-sourcepos]");
    const anchors: SourcePosAnchor[] = [];

    for (const el of els) {
      const line = parseStartLine(el.getAttribute("data-sourcepos"));
      if (line === null) {
        continue;
      }
      const offsetTop = el.getBoundingClientRect().top - containerRect.top + scrollTop;
      if (anchors.length === 0 || line > anchors[anchors.length - 1].line) {
        anchors.push({ line, offsetTop });
      }
    }
    this.cachedAnchors = anchors;
    return anchors;
  }

  getTopVisibleLine(): number {
    const anchors = this.collectAnchors();
    if (anchors.length === 0) {
      return 1;
    }
    const top = this.container.scrollTop + 12;
    let prev = anchors[0];
    for (const cur of anchors) {
      if (cur.offsetTop > top) {
        const spanPx = Math.max(1, cur.offsetTop - prev.offsetTop);
        const frac = Math.max(0, Math.min(1, (top - prev.offsetTop) / spanPx));
        return Math.round(prev.line + frac * (cur.line - prev.line));
      }
      prev = cur;
    }
    return prev.line;
  }

  scrollToSourceLine(line: number): void {
    const anchors = this.collectAnchors();
    if (anchors.length === 0) {
      return;
    }
    if (line <= anchors[0].line) {
      this.container.scrollTop = 0;
      return;
    }
    for (let i = 1; i < anchors.length; i++) {
      const prev = anchors[i - 1];
      const cur = anchors[i];
      if (line <= cur.line) {
        const spanLines = Math.max(1, cur.line - prev.line);
        const frac = (line - prev.line) / spanLines;
        this.container.scrollTop = Math.max(0, prev.offsetTop + frac * (cur.offsetTop - prev.offsetTop) - 16);
        return;
      }
    }
    const last = anchors[anchors.length - 1];
    this.container.scrollTop = Math.max(0, last.offsetTop - 16);
  }

  showError(message: string): void {
    this.article.innerHTML = "";
    const box = document.createElement("div");
    box.className = "render-error-box";
    box.textContent = `Preview error: ${message}`;
    this.article.appendChild(box);
  }
}
