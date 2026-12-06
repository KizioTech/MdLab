import { ModalShell, dialogButton } from "../ModalShell";
import {
  cloneTable,
  createEmptyTable,
  parseDelimitedTable,
  tableToMarkdown,
  type TableAlign,
  type TableModel,
} from "../../utils/tableModel";

export interface TableDialogOptions {
  model?: TableModel;
  title?: string;
  submitLabel?: string;
  onInsert: (markdown: string) => void;
}

const ALIGN_OPTIONS: Array<{ value: TableAlign; label: string }> = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

/**
 * Visual GFM table builder with editable cells, per-column alignment, Excel/CSV
 * paste support, and a live Markdown preview.
 */
export class TableDialog {
  private readonly shell: ModalShell;
  private readonly grid: HTMLElement;
  private readonly preview: HTMLPreElement;
  private readonly rowsInput: HTMLInputElement;
  private readonly colsInput: HTMLInputElement;
  private readonly headerInput: HTMLInputElement;
  private readonly hint: HTMLElement;
  private model: TableModel = createEmptyTable(3, 3, true);
  private hasHeader = true;
  private onInsert: ((markdown: string) => void) | null = null;

  constructor() {
    this.shell = new ModalShell({
      ariaLabel: "Insert table",
      className: "table-dialog",
    });

    const toolbar = document.createElement("div");
    toolbar.className = "table-dialog-toolbar";

    const rowsField = document.createElement("label");
    rowsField.className = "table-count-field";
    rowsField.textContent = "Rows ";
    this.rowsInput = document.createElement("input");
    this.rowsInput.type = "number";
    this.rowsInput.min = "0";
    this.rowsInput.max = "50";
    this.rowsInput.value = "3";
    this.rowsInput.addEventListener("change", () => this.resizeFromInputs());
    rowsField.appendChild(this.rowsInput);

    const colsField = document.createElement("label");
    colsField.className = "table-count-field";
    colsField.textContent = "Columns ";
    this.colsInput = document.createElement("input");
    this.colsInput.type = "number";
    this.colsInput.min = "1";
    this.colsInput.max = "12";
    this.colsInput.value = "3";
    this.colsInput.addEventListener("change", () => this.resizeFromInputs());
    colsField.appendChild(this.colsInput);

    const headerField = document.createElement("label");
    headerField.className = "table-check-field";
    this.headerInput = document.createElement("input");
    this.headerInput.type = "checkbox";
    this.headerInput.checked = true;
    this.headerInput.addEventListener("change", () => {
      this.hasHeader = this.headerInput.checked;
      this.renderGrid();
    });
    headerField.appendChild(this.headerInput);
    headerField.appendChild(document.createTextNode(" Header row"));

    const addRowBtn = dialogButton("+ Row");
    addRowBtn.addEventListener("click", () => {
      this.model.rows.push(this.model.header.map(() => ""));
      this.syncCounts();
      this.renderGrid();
    });

    const addColBtn = dialogButton("+ Column");
    addColBtn.addEventListener("click", () => {
      this.model.header.push("");
      this.model.rows.forEach((row) => row.push(""));
      this.model.aligns.push("left");
      this.syncCounts();
      this.renderGrid();
    });

    const removeRowBtn = dialogButton("− Row");
    removeRowBtn.addEventListener("click", () => {
      this.model.rows.pop();
      this.syncCounts();
      this.renderGrid();
    });

    const removeColBtn = dialogButton("− Column");
    removeColBtn.addEventListener("click", () => {
      if (this.model.header.length <= 1) {
        return;
      }
      this.model.header.pop();
      this.model.rows.forEach((row) => row.pop());
      this.model.aligns.pop();
      this.syncCounts();
      this.renderGrid();
    });

    toolbar.append(
      rowsField,
      colsField,
      headerField,
      addRowBtn,
      addColBtn,
      removeRowBtn,
      removeColBtn,
    );

    this.hint = document.createElement("div");
    this.hint.className = "settings-hint";
    this.hint.textContent =
      "Tip: paste tab-separated cells from Excel or Sheets into any cell. Tab moves right, Enter moves down.";

    this.grid = document.createElement("div");
    this.grid.className = "table-editor-scroll";

    const previewLabel = document.createElement("div");
    previewLabel.className = "table-preview-label";
    previewLabel.textContent = "Markdown preview";

    this.preview = document.createElement("pre");
    this.preview.className = "table-md-preview";

    const previewSection = document.createElement("div");
    previewSection.className = "table-preview-section";
    previewSection.append(previewLabel, this.preview);

    const cancelBtn = dialogButton("Cancel");
    cancelBtn.addEventListener("click", () => this.shell.close());

    const insertBtn = dialogButton("Insert", "primary");
    insertBtn.addEventListener("click", () => {
      const markdown = this.currentMarkdown();
      const callback = this.onInsert;
      this.shell.close();
      callback?.(markdown);
    });

    this.shell.footer.append(cancelBtn, insertBtn);
    this.shell.body.append(toolbar, this.hint, this.grid, previewSection);

    this.grid.addEventListener("paste", (event) => this.handlePaste(event));
  }

  open(options: TableDialogOptions): void {
    this.model = cloneTable(options.model ?? createEmptyTable(3, 3, true));
    // GFM tables always parse with a header row, so editing keeps it enabled.
    this.hasHeader = true;
    this.headerInput.checked = this.hasHeader;
    this.onInsert = options.onInsert;

    this.shell.setTitle(options.title ?? "Insert table");
    const primary = this.shell.footer.querySelector<HTMLButtonElement>(".primary-btn");
    if (primary) {
      primary.textContent = options.submitLabel ?? "Insert";
    }

    this.syncCounts();
    this.renderGrid();
    this.shell.open();
    window.requestAnimationFrame(() => {
      this.grid.querySelector<HTMLInputElement>("input")?.focus();
    });
  }

  private syncCounts(): void {
    this.rowsInput.value = String(this.model.rows.length);
    this.colsInput.value = String(this.model.header.length);
  }

  private resizeFromInputs(): void {
    const rows = Math.max(0, Math.min(50, Number(this.rowsInput.value) || 0));
    const cols = Math.max(1, Math.min(12, Number(this.colsInput.value) || 1));

    this.model.header = Array.from(
      { length: cols },
      (_, col) => this.model.header[col] ?? "",
    );
    this.model.aligns = Array.from(
      { length: cols },
      (_, col) => this.model.aligns[col] ?? "left",
    );
    this.model.rows = Array.from({ length: rows }, (_, row) =>
      Array.from(
        { length: cols },
        (_, col) => this.model.rows[row]?.[col] ?? "",
      ),
    );
    this.syncCounts();
    this.renderGrid();
  }

  private renderGrid(): void {
    const alignRow = document.createElement("div");
    alignRow.className = "table-align-row";
    this.model.header.forEach((_, col) => {
      const field = document.createElement("label");
      field.className = "table-align-field";
      const caption = document.createElement("span");
      caption.textContent = `Col ${col + 1}`;
      const align = document.createElement("select");
      align.className = "table-align-select";
      align.title = "Column alignment";
      align.setAttribute("aria-label", `Column ${col + 1} alignment`);
      for (const option of ALIGN_OPTIONS) {
        const el = document.createElement("option");
        el.value = option.value;
        el.textContent = option.label;
        align.appendChild(el);
      }
      align.value = this.model.aligns[col] ?? "left";
      align.addEventListener("change", () => {
        this.model.aligns[col] = align.value as TableAlign;
        this.updatePreview();
      });
      field.append(caption, align);
      alignRow.appendChild(field);
    });

    const table = document.createElement("table");
    table.className = "table-editor-grid";

    if (this.hasHeader) {
      const thead = table.createTHead();
      const row = thead.insertRow();
      this.model.header.forEach((value, col) => {
        const cell = document.createElement("th");
        const input = document.createElement("input");
        input.type = "text";
        input.value = value;
        input.dataset.row = "-1";
        input.dataset.col = String(col);
        input.setAttribute("aria-label", `Header column ${col + 1}`);
        input.addEventListener("input", () => {
          this.model.header[col] = input.value;
          this.updatePreview();
        });
        input.addEventListener("keydown", (event) => this.handleCellKey(event, -1, col));

        cell.appendChild(input);
        row.appendChild(cell);
      });
    }

    const tbody = table.createTBody();
    this.model.rows.forEach((rowValues, rowIndex) => {
      const row = tbody.insertRow();
      rowValues.forEach((value, col) => {
        const cell = row.insertCell();
        const input = document.createElement("input");
        input.type = "text";
        input.value = value;
        input.dataset.row = String(rowIndex);
        input.dataset.col = String(col);
        input.setAttribute("aria-label", `Row ${rowIndex + 1} column ${col + 1}`);
        input.addEventListener("input", () => {
          this.model.rows[rowIndex][col] = input.value;
          this.updatePreview();
        });
        input.addEventListener("keydown", (event) =>
          this.handleCellKey(event, rowIndex, col),
        );
        cell.appendChild(input);
      });
    });

    this.grid.replaceChildren(alignRow, table);
    this.updatePreview();
  }

  private handleCellKey(event: KeyboardEvent, row: number, col: number): void {
    if (event.key !== "Tab" && event.key !== "Enter") {
      return;
    }
    const direction = event.shiftKey ? -1 : 1;
    let nextRow = row;
    let nextCol = col;

    if (event.key === "Enter") {
      nextRow = row + 1;
    } else {
      nextCol = col + direction;
      if (nextCol >= this.model.header.length) {
        nextCol = 0;
        nextRow = row + 1;
      } else if (nextCol < 0) {
        nextCol = this.model.header.length - 1;
        nextRow = row - 1;
      }
    }

    const minRow = this.hasHeader ? -1 : 0;
    if (nextRow >= minRow && nextRow < this.model.rows.length) {
      event.preventDefault();
      this.focusCell(nextRow, nextCol);
    } else if (
      nextRow >= this.model.rows.length &&
      (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey))
    ) {
      event.preventDefault();
      this.model.rows.push(this.model.header.map(() => ""));
      this.syncCounts();
      this.renderGrid();
      this.focusCell(nextRow, event.key === "Tab" ? 0 : col);
    }
  }

  private focusCell(row: number, col: number): void {
    const safeCol = Math.max(0, Math.min(this.model.header.length - 1, col));
    const input = this.grid.querySelector<HTMLInputElement>(
      `input[data-row="${row}"][data-col="${safeCol}"]`,
    );
    input?.focus();
  }

  private handlePaste(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text.includes("\t") && !text.includes("\n")) {
      return;
    }
    const target = event.target as HTMLInputElement | null;
    if (!target || target.tagName !== "INPUT") {
      return;
    }
    event.preventDefault();
    const startRow = Number(target.dataset.row ?? "0");
    const startCol = Number(target.dataset.col ?? "0");
    const rows = parseDelimitedTable(text);
    if (rows.length === 0) {
      return;
    }

    const neededRows = startRow + rows.length;
    const neededCols = startCol + rows[0].length;

    while (this.model.header.length < neededCols) {
      this.model.header.push("");
      this.model.rows.forEach((row) => row.push(""));
      this.model.aligns.push("left");
    }
    while (this.model.rows.length < neededRows) {
      this.model.rows.push(this.model.header.map(() => ""));
    }

    rows.forEach((cells, rowOffset) => {
      const rowIndex = startRow + rowOffset;
      cells.forEach((value, colOffset) => {
        const colIndex = startCol + colOffset;
        if (rowIndex < 0) {
          this.model.header[colIndex] = value;
        } else {
          this.model.rows[rowIndex][colIndex] = value;
        }
      });
    });

    this.syncCounts();
    this.renderGrid();
  }

  private updatePreview(): void {
    this.preview.textContent = this.currentMarkdown();
  }

  private currentMarkdown(): string {
    const model = this.hasHeader
      ? this.model
      : { ...this.model, header: this.model.header.map(() => "") };
    return tableToMarkdown(model);
  }
}
