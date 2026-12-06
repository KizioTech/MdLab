import katex from "katex";
import { ModalShell, dialogButton } from "../ModalShell";

export interface MathDialogResult {
  markdown: string;
  display: boolean;
}

const TEMPLATES: Array<{ label: string; tex: string }> = [
  { label: "Fraction", tex: "\\frac{a}{b}" },
  { label: "Square root", tex: "\\sqrt{x}" },
  { label: "Sum", tex: "\\sum_{i=1}^{n} a_i" },
  { label: "Integral", tex: "\\int_{a}^{b} f(x)\\,dx" },
  { label: "Matrix", tex: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}" },
  { label: "Cases", tex: "\\begin{cases} x & x > 0 \\\\ -x & x \\le 0 \\end{cases}" },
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

    const templates = document.createElement("div");
    templates.className = "math-template-row";
    for (const template of TEMPLATES) {
      const button = dialogButton(template.label);
      button.className = "math-template-btn";
      button.addEventListener("click", () => {
        this.texArea.value = template.tex;
        this.texArea.focus();
        this.updatePreview();
      });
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
      templates,
      previewLabel,
      this.preview,
      this.errorEl,
    );
  }

  open(selectionText: string, onInsert: (result: MathDialogResult) => void): void {
    this.onInsert = onInsert;
    const looksDisplay = /^\$\$[\s\S]*\$\$$/.test(selectionText.trim());
    this.inlineRadio.checked = !looksDisplay;
    this.displayRadio.checked = looksDisplay;
    this.texArea.value = selectionText
      .trim()
      .replace(/^\$\$?/, "")
      .replace(/\$\$?$/, "")
      .trim();
    this.updatePreview();
    this.shell.open();
    this.texArea.focus();
    this.texArea.select();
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
