import katex from "katex";
import { ModalShell, dialogButton } from "../ModalShell";
import {
  applyTexTemplate,
  compileTexTemplate,
  type TexTemplate,
} from "../../utils/mathEditing";

export interface MathDialogResult {
  markdown: string;
  display: boolean;
}

export interface MathDialogOptions {
  /** TeX text to initialize the editor with (with or without `$` delimiters). */
  tex: string;
  /** Preferred inline/display mode. Detected from `$`/`$$` delimiters when omitted. */
  display?: boolean;
  /** True when editing an existing equation around the caret instead of inserting a new one. */
  editingExisting?: boolean;
  /** Selection range within `tex` to preserve when the dialog opens. */
  selectionFrom?: number;
  selectionTo?: number;
}

const TEMPLATES: TexTemplate[] = [
  compileTexTemplate("Fraction", "\\frac{§a§}{§b§}"),
  compileTexTemplate("Square root", "\\sqrt{§x§}"),
  compileTexTemplate("Sum", "\\sum_{i=1}^{n} a_i"),
  compileTexTemplate("Integral", "\\int_{a}^{b} f(x)\\,dx"),
  compileTexTemplate(
    "Matrix",
    "\\begin{pmatrix} §a§ & b \\\\ c & d \\end{pmatrix}",
  ),
  compileTexTemplate(
    "Cases",
    "\\begin{cases} x & x > 0 \\\\ -x & x \\le 0 \\end{cases}",
  ),
];

/** LaTeX builder with inline/display modes, common templates, and a live KaTeX preview. */
export class MathDialog {
  private readonly shell: ModalShell;
  private readonly inlineRadio: HTMLInputElement;
  private readonly displayRadio: HTMLInputElement;
  private readonly texArea: HTMLTextAreaElement;
  private readonly preview: HTMLElement;
  private readonly errorEl: HTMLElement;
  private onInsert: ((result: MathDialogResult) => void) | null = null;

  constructor() {
    this.shell = new ModalShell({ ariaLabel: "Insert math", className: "insert-dialog" });

    const modeRow = document.createElement("div");
    modeRow.className = "dialog-radio-row";

    const inlineLabel = document.createElement("label");
    inlineLabel.className = "table-check-field";
    this.inlineRadio = document.createElement("input");
    this.inlineRadio.type = "radio";
    this.inlineRadio.name = "mdlab-math-mode";
    this.inlineRadio.value = "inline";
    this.inlineRadio.checked = true;
    inlineLabel.append(this.inlineRadio, document.createTextNode(" Inline $…$"));

    const displayLabel = document.createElement("label");
    displayLabel.className = "table-check-field";
    this.displayRadio = document.createElement("input");
    this.displayRadio.type = "radio";
    this.displayRadio.name = "mdlab-math-mode";
    this.displayRadio.value = "display";
    displayLabel.append(this.displayRadio, document.createTextNode(" Display $$…$$"));

    modeRow.append(inlineLabel, displayLabel);

    this.texArea = document.createElement("textarea");
    this.texArea.className = "settings-textarea math-dialog-area";
    this.texArea.rows = 6;
    this.texArea.spellcheck = false;
    this.texArea.placeholder = "E = mc^2";
    this.texArea.addEventListener("input", () => this.updatePreview());
    this.texArea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.submit();
      }
    });

    const templateHint = document.createElement("div");
    templateHint.className = "settings-hint";
    templateHint.textContent =
      "Templates insert at the cursor — place the cursor inside a matrix to nest a fraction or root.";

    const templates = document.createElement("div");
    templates.className = "math-template-row";
    for (const template of TEMPLATES) {
      const button = dialogButton(template.label);
      button.className = "math-template-btn";
      button.title = `Insert ${template.label.toLowerCase()} at the cursor`;
      button.addEventListener("mousedown", (event) => {
        // Keep focus and the textarea selection intact while clicking a template.
        event.preventDefault();
      });
      button.addEventListener("click", () => this.insertTemplate(template));
      templates.appendChild(button);
    }

    const previewLabel = document.createElement("div");
    previewLabel.className = "table-preview-label";
    previewLabel.textContent = "Preview";

    this.preview = document.createElement("div");
    this.preview.className = "math-dialog-preview";
    this.errorEl = document.createElement("div");
    this.errorEl.className = "settings-hint math-dialog-error";

    const cancel = dialogButton("Cancel");
    cancel.addEventListener("click", () => this.shell.close());
    const insert = dialogButton("Insert", "primary");
    insert.addEventListener("click", () => this.submit());

    this.inlineRadio.addEventListener("change", () => this.updatePreview());
    this.displayRadio.addEventListener("change", () => this.updatePreview());

    this.shell.footer.append(cancel, insert);
    this.shell.body.append(
      modeRow,
      this.texArea,
      templateHint,
      templates,
      previewLabel,
      this.preview,
      this.errorEl,
    );
  }

  open(
    options: MathDialogOptions | string,
    onInsert: (result: MathDialogResult) => void,
  ): void {
    this.onInsert = onInsert;
    const opts: MathDialogOptions =
      typeof options === "string" ? { tex: options } : options;
    const editingExisting = opts.editingExisting ?? false;

    let tex = opts.tex;
    let display = opts.display;
    let selectionFrom = opts.selectionFrom;
    let selectionTo = opts.selectionTo;

    if (editingExisting) {
      const leading = /^\s*/.exec(tex)?.[0].length ?? 0;
      const trailing = /\s*$/.exec(tex)?.[0].length ?? 0;
      const end = Math.max(leading, tex.length - trailing);
      const original = tex;
      tex = original.slice(leading, end);
      if (selectionFrom !== undefined && selectionTo !== undefined) {
        const rawFrom = Math.min(selectionFrom, selectionTo) - leading;
        const rawTo = Math.max(selectionFrom, selectionTo) - leading;
        const clampedFrom = Math.max(0, Math.min(tex.length, rawFrom));
        const clampedTo = Math.max(clampedFrom, Math.min(tex.length, rawTo));
        selectionFrom = clampedFrom;
        selectionTo = clampedTo;
      } else {
        selectionFrom = tex.length;
        selectionTo = tex.length;
      }
      if (display === undefined) {
        display = false;
      }
    } else {
      const trimmed = tex.trim();
      if (display === undefined) {
        if (/^\$\$[\s\S]*\$\$$/.test(trimmed)) {
          display = true;
        } else if (/^\$[\s\S]*\$$/.test(trimmed)) {
          display = false;
        }
      }
      tex = trimmed.replace(/^\$\$?/, "").replace(/\$\$?$/, "").trim();
    }

    const looksDisplay = display ?? false;
    this.inlineRadio.checked = !looksDisplay;
    this.displayRadio.checked = looksDisplay;
    this.texArea.value = tex;
    this.updatePreview();
    this.shell.open();

    const start =
      selectionFrom !== undefined && selectionTo !== undefined
        ? Math.max(0, Math.min(tex.length, selectionFrom))
        : 0;
    const end =
      selectionFrom !== undefined && selectionTo !== undefined
        ? Math.max(start, Math.min(tex.length, selectionTo))
        : tex.length;

    this.texArea.focus();
    this.texArea.setSelectionRange(start, end);
    window.requestAnimationFrame(() => {
      if (!this.shell.isOpen()) {
        return;
      }
      this.texArea.focus();
      this.texArea.setSelectionRange(start, end);
    });
  }

  private insertTemplate(template: TexTemplate): void {
    const edit = applyTexTemplate(
      this.texArea.value,
      this.texArea.selectionStart,
      this.texArea.selectionEnd,
      template,
    );
    this.texArea.value = edit.value;
    this.texArea.focus();
    this.texArea.setSelectionRange(edit.selectionFrom, edit.selectionTo);
    this.updatePreview();
  }

  private updatePreview(): void {
    const tex = this.texArea.value.trim();
    this.preview.replaceChildren();
    this.errorEl.textContent = "";
    if (!tex) {
      this.preview.textContent = "Type LaTeX to preview it.";
      return;
    }
    try {
      katex.render(tex, this.preview, {
        displayMode: this.displayRadio.checked,
        throwOnError: false,
        strict: false,
      });
    } catch (error) {
      this.preview.textContent = "";
      this.errorEl.textContent = error instanceof Error ? error.message : String(error);
    }
  }

  private submit(): void {
    const tex = this.texArea.value.trim();
    if (!tex) {
      this.texArea.focus();
      return;
    }
    const display = this.displayRadio.checked;
    const markdown = display ? `$$\n${tex}\n$$` : `$${tex}$`;
    const callback = this.onInsert;
    this.shell.close();
    callback?.({ markdown, display });
  }
}
