import { ModalShell, dialogButton } from "../ModalShell";
import { getSupportedCodeLanguages } from "../../preview/codeHighlighter";

export interface CodeDialogContext {
  selectionText: string;
}

export interface CodeDialogResult {
  markdown: string;
  bodyOffset: number;
  bodyLength: number;
}

/** Fenced code block builder with a language picker and long-fence protection. */
export class CodeDialog {
  private readonly shell: ModalShell;
  private readonly languageInput: HTMLInputElement;
  private readonly codeArea: HTMLTextAreaElement;
  private readonly preview: HTMLElement;
  private onInsert: ((result: CodeDialogResult) => void) | null = null;

  constructor() {
    this.shell = new ModalShell({
      ariaLabel: "Insert code block",
      className: "insert-dialog code-dialog",
    });

    const fields = document.createElement("div");
    fields.className = "dialog-field-grid";

    const langField = document.createElement("label");
    langField.className = "settings-field";
    langField.innerHTML = "<span>Language</span>";
    this.languageInput = document.createElement("input");
    this.languageInput.className = "settings-input";
    this.languageInput.setAttribute("list", "mdlab-code-languages");
    this.languageInput.placeholder = "text";
    const dataList = document.createElement("datalist");
    dataList.id = "mdlab-code-languages";
    for (const language of getSupportedCodeLanguages()) {
      const option = document.createElement("option");
      option.value = language;
      dataList.appendChild(option);
    }
    langField.append(this.languageInput, dataList);
    fields.appendChild(langField);

    const codeField = document.createElement("label");
    codeField.className = "settings-field";
    const codeLabel = document.createElement("span");
    codeLabel.textContent = "Code";
    this.codeArea = document.createElement("textarea");
    this.codeArea.className = "settings-textarea code-dialog-area";
    this.codeArea.rows = 12;
    this.codeArea.spellcheck = false;
    this.codeArea.placeholder = "Paste or type code…";
    this.codeArea.addEventListener("input", () => this.updatePreview());
    this.codeArea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.submit();
      }
    });
    codeField.append(codeLabel, this.codeArea);
    fields.appendChild(codeField);

    this.languageInput.addEventListener("input", () => this.updatePreview());
    this.languageInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.submit();
      }
    });

    const previewLabel = document.createElement("div");
    previewLabel.className = "table-preview-label";
    previewLabel.textContent = "Markdown preview";
    this.preview = document.createElement("pre");
    this.preview.className = "table-md-preview";

    const cancel = dialogButton("Cancel");
    cancel.addEventListener("click", () => this.shell.close());
    const insert = dialogButton("Insert", "primary");
    insert.addEventListener("click", () => this.submit());

    this.shell.footer.append(cancel, insert);
    this.shell.body.append(fields, previewLabel, this.preview);
  }

  open(context: CodeDialogContext, onInsert: (result: CodeDialogResult) => void): void {
    this.onInsert = onInsert;
    this.codeArea.value = context.selectionText;
    this.languageInput.value = "text";
    this.updatePreview();
    this.shell.open();
    if (context.selectionText) {
      this.codeArea.focus();
      this.codeArea.setSelectionRange(0, 0);
    } else {
      this.languageInput.focus();
    }
  }

  private build(): CodeDialogResult {
    const code = this.codeArea.value.replace(/\r\n?/g, "\n");
    const language = this.languageInput.value.trim().replace(/\s+/g, "");
    const longestRun = Math.max(
      0,
      ...(code.match(/`+/g) ?? []).map((run) => run.length),
    );
    const fence = "`".repeat(Math.max(3, longestRun + 1));
    const opening = `${fence}${language}\n`;
    const markdown = `${opening}${code}\n${fence}`;
    return {
      markdown,
      bodyOffset: opening.length,
      bodyLength: code.length,
    };
  }

  private updatePreview(): void {
    this.preview.textContent = this.build().markdown;
  }

  private submit(): void {
    const result = this.build();
    const callback = this.onInsert;
    this.shell.close();
    callback?.(result);
  }
}
