import type { LoadedStylesheets } from "../types";
import { computePageBreaks, type MeasuredBlock } from "../utils/printPagination";
import { ModalShell, dialogButton } from "./ModalShell";

export interface PrintPreviewCallbacks {
  getRenderedHtml: () => string;
  getTitle: () => string;
  getStylesheets: () => LoadedStylesheets;
  onPrintSystem: () => void;
}

type PaperSize = "a4" | "letter";

const PAPER_DIMS_PX: Record<PaperSize, { width: number; contentHeight: number; label: string }> = {
  a4: { width: 794, contentHeight: 960, label: "A4 (210 × 297 mm)" },
  letter: { width: 816, contentHeight: 900, label: "Letter (8.5 × 11 in)" },
};

const EQUATION_AND_BLOCK_SELECTOR = [
  ".mdlab-math-display",
  ".mdlab-tex-svg",
  ".katex-display",
  'mjx-container[display="true"]',
  ".callout",
  ".mdlab-quiz",
  ".mdlab-structured-block",
  "pre",
  "blockquote",
  "figure",
  "table",
].join(", ");

function collectKatexStyles(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = Array.from(sheet.cssRules);
      for (const rule of rules) {
        const text = rule.cssText;
        if (text.includes(".katex") || text.includes("@font-face")) {
          chunks.push(text);
        }
      }
    } catch {
      // Ignore cross-origin sheets if any.
    }
  }
  return chunks.join("\n");
}

/**
 * Interactive Print Preview modal applying project preview + print stylesheets
 * and showing page breaks that avoid splitting display equations.
 */
export class PrintPreviewModal {
  private readonly shell: ModalShell;
  private readonly callbacks: PrintPreviewCallbacks;
  private readonly paperSelect: HTMLSelectElement;
  private readonly statusEl: HTMLElement;
  private readonly iframe: HTMLIFrameElement;
  private paperSize: PaperSize = "a4";

  constructor(callbacks: PrintPreviewCallbacks) {
    this.callbacks = callbacks;

    this.shell = new ModalShell({
      ariaLabel: "Print Preview",
      className: "print-preview-modal",
    });

    const toolbar = document.createElement("div");
    toolbar.className = "print-preview-toolbar";

    const sizeLabel = document.createElement("label");
    sizeLabel.className = "print-preview-size-label";
    sizeLabel.textContent = "Paper ";
    this.paperSelect = document.createElement("select");
    this.paperSelect.className = "settings-input";
    for (const [key, cfg] of Object.entries(PAPER_DIMS_PX)) {
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = cfg.label;
      this.paperSelect.appendChild(opt);
    }
    this.paperSelect.addEventListener("change", () => {
      this.paperSize = this.paperSelect.value as PaperSize;
      this.renderDocument();
    });
    sizeLabel.appendChild(this.paperSelect);

    this.statusEl = document.createElement("span");
    this.statusEl.className = "print-preview-status";

    toolbar.append(sizeLabel, this.statusEl);

    this.iframe = document.createElement("iframe");
    this.iframe.className = "print-preview-frame";
    this.iframe.title = "Print preview document";

    const closeBtn = dialogButton("Close");
    closeBtn.addEventListener("click", () => this.shell.close());

    const printBtn = dialogButton("Print / Save as PDF", "primary");
    printBtn.addEventListener("click", () => {
      if (this.iframe.contentWindow) {
        this.iframe.contentWindow.focus();
        this.iframe.contentWindow.print();
      } else {
        this.callbacks.onPrintSystem();
      }
    });

    this.shell.body.append(toolbar, this.iframe);
    this.shell.footer.append(closeBtn, printBtn);
  }

  open(): void {
    this.shell.setTitle(`Print Preview — ${this.callbacks.getTitle()}`);
    this.shell.open();
    this.renderDocument();
  }

  private renderDocument(): void {
    const sheets = this.callbacks.getStylesheets();
    const dims = PAPER_DIMS_PX[this.paperSize];
    const katexCss = collectKatexStyles();

    const basePrintCss = `
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 24px;
        background: #cbd5e1;
        color: #0f172a;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 11pt;
        line-height: 1.6;
      }
      .print-sheet {
        width: ${dims.width}px;
        margin: 0 auto;
        padding: 56px 64px;
        background: #ffffff;
        box-shadow: 0 8px 30px rgba(15, 23, 42, 0.22);
      }
      .markdown-body { max-width: none; }
      .markdown-body pre, .code-block-shell {
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        padding: 10px 12px;
        overflow-x: auto;
      }
      .markdown-body table { border-collapse: collapse; width: fit-content; max-width: 100%; margin: 1em auto; display: block; overflow-x: auto; }
      .markdown-body th, .markdown-body td { border: 1px solid #cbd5e1; padding: 6px 10px; }
      .markdown-body img, .markdown-body video { display: block; max-width: 100%; height: auto; margin-left: auto; margin-right: auto; }
      .markdown-body [align="center"] img, .markdown-body [align="center"] video { margin-left: auto; margin-right: auto; }
      .markdown-body [align="right"] img, .markdown-body [align="right"] video { margin-left: auto; margin-right: 0; }
      .markdown-body [align="left"] img, .markdown-body [align="left"] video { margin-left: 0; margin-right: auto; }
      .markdown-body [align="center"] table { margin-left: auto; margin-right: auto; }
      .markdown-body [align="right"] table { margin-left: auto; margin-right: 0; }
      .markdown-body [align="left"] table { margin-left: 0; margin-right: auto; }
      .markdown-body figure { margin: 1.2em 0; text-align: center; }
      .markdown-body .mdlab-table-wrap { margin: 1em 0; }
      .callout, .mdlab-quiz, .mdlab-structured-block, .mdlab-frontmatter {
        margin: 1em 0;
        padding: 10px 14px;
        border: 1px solid #cbd5e1;
        border-left: 4px solid #2563eb;
        border-radius: 6px;
        background: #f8fafc;
      }
      .mdlab-math-display { display: block; text-align: center; margin: 1em 0; }
      .mdlab-tex-svg svg, .mdlab-mermaid svg, .markdown-body img { max-width: 100%; height: auto; }
      .mdlab-table-toolbar, .preview-insert-table-btn, .code-copy-btn { display: none !important; }
      .mdlab-math-display, .mdlab-tex-svg, .katex-display, mjx-container[display="true"],
      .callout, .mdlab-quiz, .mdlab-structured-block, pre, blockquote, figure, img, table {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      h1, h2, h3, h4, h5, h6 {
        break-after: avoid;
        page-break-after: avoid;
      }
      .print-page-break {
        display: flex;
        align-items: center;
        gap: 10px;
        margin: 18px -64px;
        padding: 6px 64px;
        background: #e2e8f0;
        border-top: 1px dashed #64748b;
        border-bottom: 1px dashed #64748b;
        color: #475569;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        break-before: page;
        page-break-before: always;
      }
      @media print {
        body { background: #ffffff; padding: 0; }
        .print-sheet { width: auto; margin: 0; padding: 0; box-shadow: none; }
        .print-page-break { display: none; break-before: page; page-break-before: always; }
      }
    `;

    const bodyHtml = this.callbacks.getRenderedHtml();
    const docHtml = `<!doctype html>
      <html>
        <head>
          <meta charset="utf-8">
          <style>${katexCss}</style>
          <style>${basePrintCss}</style>
          <style id="project-preview-css">${sheets.previewCss ?? ""}</style>
          <style id="project-print-css">${sheets.printCss ?? ""}</style>
        </head>
        <body>
          <div class="print-sheet">
            <article class="markdown-body">${bodyHtml}</article>
          </div>
        </body>
      </html>`;

    this.iframe.onload = () => {
      this.applyPageBreaks(dims.contentHeight, sheets);
    };
    this.iframe.srcdoc = docHtml;
  }

  private applyPageBreaks(pageContentHeight: number, sheets: LoadedStylesheets): void {
    const doc = this.iframe.contentDocument;
    if (!doc) {
      return;
    }
    const article = doc.querySelector<HTMLElement>(".markdown-body");
    if (!article) {
      return;
    }

    const children = Array.from(article.children).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && !el.classList.contains("print-page-break"),
    );

    const measured: MeasuredBlock[] = children.map((el, index) => {
      const rect = el.getBoundingClientRect();
      const avoidBreak =
        el.matches(EQUATION_AND_BLOCK_SELECTOR) ||
        el.querySelector(EQUATION_AND_BLOCK_SELECTOR) !== null;
      return {
        index,
        top: el.offsetTop,
        height: rect.height || el.offsetHeight,
        avoidBreak,
      };
    });

    const decisions = computePageBreaks(measured, pageContentHeight);
    for (const br of decisions) {
      const target = children[br.beforeBlockIndex];
      if (!target) {
        continue;
      }
      const marker = doc.createElement("div");
      marker.className = "print-page-break";
      marker.textContent = `Page ${br.pageNumber}`;
      target.parentElement?.insertBefore(marker, target);
    }

    const cssParts: string[] = [];
    if (sheets.resolvedPreviewPath) {
      cssParts.push("Preview CSS loaded");
    }
    if (sheets.resolvedPrintPath) {
      cssParts.push("Print CSS loaded");
    }
    const cssNote = cssParts.length > 0 ? cssParts.join(" + ") : "Default print styles";
    const pages = decisions.length + 1;
    this.statusEl.textContent = `${cssNote} · ${pages} page${pages === 1 ? "" : "s"} (equations kept intact)`;
  }
}
