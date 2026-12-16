import DOMPurify from "dompurify";
import { convertFileSrc } from "@tauri-apps/api/core";
import { renderMathInContainer, type MathRenderConfig } from "./mathRenderer";
import { highlightCodeBlocks } from "./codeHighlighter";
import { renderMermaidDiagrams } from "./mermaidRenderer";
import {
  classifyImageSource,
  resolveRelativePath,
  safeDecodeURIComponent,
  toLocalImagePath,
} from "../utils/markdownPaths";
import { tableToMarkdown, type TableAlign, type TableModel } from "../utils/tableModel";

export interface PreviewCallbacks {
  onOpenRelativeFile: (absPath: string) => void;
  /** Maps a root-relative path such as `/images/a.png` to the open project root. */
  resolveProjectPath?: (rootRelative: string) => string | null;
  /** Replaces a 1-based, inclusive line range in the Markdown source. */
  onReplaceLines?: (startLine: number, endLine: number, markdown: string) => void;
  /** Lets the shell pause re-rendering while a preview table is being edited. */
  onTableEditStateChange?: (editing: boolean) => void;
  onInsertTableRequested?: () => void;
}

interface SourcePosAnchor {
  line: number;
  offsetTop: number;
}

interface FailedRemoteImage {
  src: string;
  alt: string;
  title: string;
}

interface TableRange {
  startLine: number;
  endLine: number;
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

function parseTableRange(sourcepos: string | null): TableRange | null {
  if (!sourcepos) {
    return null;
  }
  const match = /^(\d+):\d+-(\d+):\d+$/.exec(sourcepos.trim());
  if (!match) {
    return null;
  }
  const startLine = Number.parseInt(match[1], 10);
  const endLine = Number.parseInt(match[2], 10);
  if (!Number.isFinite(startLine) || !Number.isFinite(endLine)) {
    return null;
  }
  return { startLine, endLine };
}

function cellText(cell: HTMLElement): string {
  return cell.innerText
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function tableModelFromElement(table: HTMLTableElement): TableModel {
  const headerRow = table.tHead?.rows[0] ?? table.rows[0] ?? null;
  const headerCells = headerRow ? Array.from(headerRow.cells) : [];
  const bodyRows: HTMLTableRowElement[] = [];
  if (table.tBodies.length > 0) {
    for (const body of Array.from(table.tBodies)) {
      bodyRows.push(...Array.from(body.rows));
    }
  } else {
    bodyRows.push(...Array.from(table.rows).slice(headerRow ? 1 : 0));
  }

  const columnCount = Math.max(
    headerCells.length,
    ...bodyRows.map((row) => row.cells.length),
  );

  const alignOf = (cell: HTMLTableCellElement | undefined): TableAlign => {
    const value = (cell?.getAttribute("align") ?? cell?.style.textAlign ?? "left").toLowerCase();
    return value === "center" || value === "right" ? value : "left";
  };

  return {
    header: Array.from({ length: columnCount }, (_, col) =>
      headerCells[col] ? cellText(headerCells[col]) : "",
    ),
    rows: bodyRows.map((row) =>
      Array.from({ length: columnCount }, (_, col) =>
        row.cells[col] ? cellText(row.cells[col]) : "",
      ),
    ),
    aligns: Array.from({ length: columnCount }, (_, col) => alignOf(headerCells[col])),
  };
}

/**
 * Renders sanitized Markdown HTML with syntax highlighting, math, Mermaid diagrams,
 * relative images/links, anchor scrolling, editable tables, and `data-sourcepos` scroll mapping.
 */
export class MarkdownPreview {
  private readonly container: HTMLElement;
  private readonly warningsBanner: HTMLElement;
  private readonly article: HTMLElement;
  private readonly callbacks: PreviewCallbacks;
  private readonly insertTableButton: HTMLButtonElement;
  private readonly anchorResizeObserver: ResizeObserver;
  private renderSeq = 0;
  private currentBaseDir: string | null = null;
  private currentProjectRoot: string | null = null;
  private cachedAnchors: SourcePosAnchor[] | null = null;
  private loadRemoteImages = true;
  private failedRemoteImages: FailedRemoteImage[] = [];
  private editingTable: HTMLTableElement | null = null;
  private editingTableRange: TableRange | null = null;
  private editingTableOriginal: HTMLTableElement | null = null;

  constructor(parent: HTMLElement, callbacks: PreviewCallbacks) {
    this.callbacks = callbacks;

    this.container = document.createElement("div");
    this.container.className = "preview-scroller";

    this.warningsBanner = document.createElement("div");
    this.warningsBanner.className = "preview-warnings-bar hidden";
    this.warningsBanner.setAttribute("role", "status");
    this.container.appendChild(this.warningsBanner);

    this.article = document.createElement("article");
    this.article.className = "markdown-body";
    this.container.appendChild(this.article);
    this.anchorResizeObserver = new ResizeObserver(() => {
      this.cachedAnchors = null;
    });
    this.anchorResizeObserver.observe(this.container);
    this.anchorResizeObserver.observe(this.article);

    this.insertTableButton = document.createElement("button");
    this.insertTableButton.type = "button";
    this.insertTableButton.className = "preview-insert-table-btn";
    this.insertTableButton.textContent = "+ Table";
    this.insertTableButton.title = "Insert a table at the cursor";
    this.insertTableButton.addEventListener("click", () => {
      this.callbacks.onInsertTableRequested?.();
    });

    parent.appendChild(this.container);
    parent.appendChild(this.insertTableButton);

    this.article.addEventListener("click", (e) => this.handleLinkClick(e));
    this.article.addEventListener("dblclick", (e) => {
      const table = (e.target as HTMLElement | null)?.closest("table");
      const wrap = table?.closest<HTMLElement>(".mdlab-table-wrap");
      if (table instanceof HTMLTableElement && wrap) {
        this.beginTableEdit(wrap, table);
      }
    });

    window.addEventListener("resize", () => {
      this.cachedAnchors = null;
    });
    window.addEventListener("online", () => this.retryFailedRemoteImages());
  }

  setLoadRemoteImages(load: boolean): void {
    this.loadRemoteImages = load;
  }

  async updateHtml(
    rawHtml: string,
    mathConfig: MathRenderConfig,
    baseDir: string | null,
    preserveScroll = true,
    projectRoot: string | null = null,
  ): Promise<void> {
    const seq = ++this.renderSeq;
    const previousScrollTop = this.container.scrollTop;
    this.currentBaseDir = baseDir;
    this.currentProjectRoot = projectRoot;
    this.cachedAnchors = null;
    this.failedRemoteImages = [];

    const cleanHtml = DOMPurify.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      ADD_ATTR: [
        "target",
        "lang",
        "data-sourcepos",
        "data-math-id",
        "data-math-display",
        "data-math-tex",
        "align",
      ],
    });
    this.article.innerHTML = cleanHtml;

    this.resolveImages(baseDir);
    this.decorateTables();
    highlightCodeBlocks(this.article);

    const [mathIssues] = await Promise.all([
      renderMathInContainer(this.article, mathConfig, () => seq !== this.renderSeq),
      renderMermaidDiagrams(this.article, () => seq !== this.renderSeq),
    ]);

    if (seq === this.renderSeq) {
      this.cachedAnchors = null;
      if (preserveScroll) {
        this.container.scrollTop = previousScrollTop;
      }
      if (mathIssues.length > 0) {
        const mathWarnings = mathIssues.map((issue) =>
          issue.line > 0
            ? `Line ${issue.line}: ${issue.engine} math error: ${issue.message}`
            : `${issue.engine} math error: ${issue.message}`,
        );
        this.appendWarnings(mathWarnings);
      }
    }
  }

  private resolveImages(baseDir: string | null): void {
    const imgs = Array.from(this.article.querySelectorAll<HTMLImageElement>("img"));
    for (const img of imgs) {
      const rawSrc = img.getAttribute("src")?.trim();
      if (!rawSrc) {
        continue;
      }
      img.loading = "lazy";

      const kind = classifyImageSource(rawSrc);
      if (kind === "data") {
        continue;
      }

      if (kind === "remote") {
        if (!this.loadRemoteImages) {
          this.replaceWithRemotePlaceholder(img, rawSrc);
          continue;
        }
        this.attachRemoteErrorFallback(img, rawSrc);
        continue;
      }

      const localPath = toLocalImagePath(rawSrc, kind, baseDir);
      if (!localPath) {
        this.replaceWithImageFallback(
          img,
          rawSrc,
          "Save this file to resolve relative images.",
        );
        continue;
      }

      img.src = convertFileSrc(localPath);

      let projectCandidate: string | null = null;
      if (kind === "abs-posix" && this.currentProjectRoot) {
        const resolved =
          this.callbacks.resolveProjectPath?.(rawSrc) ??
          resolveRelativePath(this.currentProjectRoot, rawSrc);
        projectCandidate = convertFileSrc(resolved);
      }

      let triedProjectCandidate = false;
      img.addEventListener("error", () => {
        if (projectCandidate && !triedProjectCandidate) {
          triedProjectCandidate = true;
          img.src = projectCandidate;
          return;
        }
        this.replaceWithImageFallback(img, rawSrc);
      });
    }
  }

  private attachRemoteErrorFallback(img: HTMLImageElement, rawSrc: string): void {
    img.addEventListener(
      "error",
      () => {
        this.failedRemoteImages.push({
          src: rawSrc,
          alt: img.alt,
          title: img.title,
        });
        this.replaceWithImageFallback(img, rawSrc, "Remote image could not be loaded.");
      },
      { once: true },
    );
  }

  private retryFailedRemoteImages(): void {
    if (!this.loadRemoteImages) {
      return;
    }
    const failed = this.failedRemoteImages.splice(0);
    for (const item of failed) {
      const existing = this.article.querySelector<HTMLElement>(
        `[data-mdlab-failed-src="${CSS.escape(item.src)}"]`,
      );
      if (!existing) {
        continue;
      }
      const img = document.createElement("img");
      img.src = item.src;
      img.alt = item.alt;
      if (item.title) {
        img.title = item.title;
      }
      img.loading = "lazy";
      this.attachRemoteErrorFallback(img, item.src);
      existing.replaceWith(img);
    }
  }

  private replaceWithImageFallback(
    img: HTMLImageElement,
    rawSrc: string,
    hint?: string,
  ): void {
    if (!img.isConnected) {
      return;
    }
    const span = document.createElement("span");
    span.className = "img-fallback";
    span.textContent = img.alt.trim() || "Image unavailable";
    span.title = [hint, `Could not load: ${rawSrc}`].filter(Boolean).join(" ");
    span.dataset.mdlabFailedSrc = rawSrc;
    img.replaceWith(span);
  }

  private replaceWithRemotePlaceholder(img: HTMLImageElement, rawSrc: string): void {
    const wrap = document.createElement("span");
    wrap.className = "img-fallback img-fallback-remote";

    const label = document.createElement("span");
    label.textContent = img.alt.trim() || "Remote image";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "img-load-remote-btn";
    button.textContent = "Load";
    button.title = `Load remote image: ${rawSrc}`;

    button.addEventListener("click", () => {
      const next = document.createElement("img");
      next.src = rawSrc;
      next.alt = img.alt;
      if (img.title) {
        next.title = img.title;
      }
      next.loading = "lazy";
      this.attachRemoteErrorFallback(next, rawSrc);
      wrap.replaceWith(next);
    });

    wrap.appendChild(label);
    wrap.appendChild(button);
    img.replaceWith(wrap);
  }

  private decorateTables(): void {
    const tables = Array.from(this.article.querySelectorAll<HTMLTableElement>("table"));
    for (const table of tables) {
      if (table.parentElement?.classList.contains("mdlab-table-wrap")) {
        continue;
      }
      const range = parseTableRange(table.getAttribute("data-sourcepos"));
      if (!range) {
        continue;
      }

      const wrap = document.createElement("div");
      wrap.className = "mdlab-table-wrap";
      table.replaceWith(wrap);
      wrap.appendChild(table);

      const toolbar = document.createElement("div");
      toolbar.className = "mdlab-table-toolbar";

      const editBtn = this.tableButton("Edit", "Edit this table in place");
      const addRowBtn = this.tableButton("+ Row", "Append a row");
      const addColBtn = this.tableButton("+ Column", "Append a column");
      const doneBtn = this.tableButton("Done", "Commit table changes (Ctrl+Enter)", "primary");
      const cancelBtn = this.tableButton("Cancel", "Discard table changes");
      editBtn.dataset.tableAction = "edit";
      addRowBtn.dataset.tableAction = "add-row";
      addColBtn.dataset.tableAction = "add-column";
      doneBtn.dataset.tableAction = "done";
      cancelBtn.dataset.tableAction = "cancel";

      editBtn.addEventListener("click", () => this.beginTableEdit(wrap, table));
      addRowBtn.addEventListener("click", () => {
        if (this.editingTable !== table) {
          this.beginTableEdit(wrap, table);
        }
        this.appendTableRow(table);
      });
      addColBtn.addEventListener("click", () => {
        if (this.editingTable !== table) {
          this.beginTableEdit(wrap, table);
        }
        this.appendTableColumn(table);
      });
      doneBtn.addEventListener("click", () => this.commitTableEdit());
      cancelBtn.addEventListener("click", () => this.cancelTableEdit());

      toolbar.append(editBtn, addRowBtn, addColBtn, doneBtn, cancelBtn);
      wrap.appendChild(toolbar);
      this.syncTableToolbar(wrap);

      table.addEventListener("keydown", (event) => {
        if (this.editingTable !== table) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          this.cancelTableEdit();
          return;
        }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          this.commitTableEdit();
          return;
        }
        if (event.key === "Tab") {
          event.preventDefault();
          this.moveTableFocus(table, event.shiftKey ? -1 : 1);
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          document.execCommand("insertLineBreak");
        }
      });
    }
  }

  private moveTableFocus(table: HTMLTableElement, direction: -1 | 1): void {
    const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>("th, td"));
    if (cells.length === 0) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const currentIndex = cells.findIndex((cell) => cell === active || cell.contains(active));
    if (currentIndex === -1) {
      cells[0].focus();
      return;
    }
    const nextIndex = currentIndex + direction;
    if (nextIndex >= 0 && nextIndex < cells.length) {
      cells[nextIndex].focus();
      return;
    }
    if (direction > 0 && nextIndex >= cells.length) {
      this.appendTableRow(table);
    }
  }

  private tableButton(
    label: string,
    title: string,
    variant?: "primary",
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className =
      variant === "primary"
        ? "mdlab-table-btn mdlab-table-btn-primary"
        : "mdlab-table-btn";
    button.textContent = label;
    button.title = title;
    return button;
  }

  /** Enables only the actions that make sense for the current table state. */
  private syncTableToolbar(wrap: HTMLElement): void {
    const editing = wrap.classList.contains("editing");
    const setEnabled = (action: string, enabled: boolean): void => {
      const button = wrap.querySelector<HTMLButtonElement>(
        `[data-table-action="${action}"]`,
      );
      if (button) {
        button.disabled = !enabled;
      }
    };
    setEnabled("edit", !editing);
    setEnabled("add-row", !this.editingTable || editing);
    setEnabled("add-column", !this.editingTable || editing);
    setEnabled("done", editing);
    setEnabled("cancel", editing);
  }

  private beginTableEdit(wrap: HTMLElement, table: HTMLTableElement): void {
    if (this.editingTable) {
      return;
    }
    const range = parseTableRange(table.getAttribute("data-sourcepos"));
    if (!range) {
      return;
    }

    this.editingTable = table;
    this.editingTableRange = range;
    this.editingTableOriginal = table.cloneNode(true) as HTMLTableElement;

    wrap.classList.add("editing");
    this.syncTableToolbar(wrap);
    for (const cell of Array.from(table.querySelectorAll<HTMLTableCellElement>("th, td"))) {
      cell.contentEditable = "true";
      cell.spellcheck = false;
    }

    const firstCell = table.querySelector<HTMLTableCellElement>("th, td");
    firstCell?.focus();
    this.callbacks.onTableEditStateChange?.(true);
  }

  private appendTableRow(table: HTMLTableElement): void {
    if (this.editingTable !== table) {
      return;
    }
    const columnCount = table.rows[0]?.cells.length ?? 1;
    const body = table.tBodies[0] ?? table.createTBody();
    const row = body.insertRow();
    for (let index = 0; index < columnCount; index += 1) {
      const cell = row.insertCell();
      cell.contentEditable = "true";
      cell.spellcheck = false;
      cell.textContent = "";
    }
    row.cells[0]?.focus();
  }

  private appendTableColumn(table: HTMLTableElement): void {
    if (this.editingTable !== table) {
      return;
    }
    for (const row of Array.from(table.rows)) {
      const header = row.parentElement?.tagName === "THEAD";
      const cell = document.createElement(header ? "th" : "td");
      cell.contentEditable = "true";
      cell.spellcheck = false;
      row.appendChild(cell);
    }
    table.rows[0]?.cells[table.rows[0].cells.length - 1]?.focus();
  }

  private endTableEdit(): void {
    if (!this.editingTable) {
      return;
    }
    for (const cell of Array.from(
      this.editingTable.querySelectorAll<HTMLTableCellElement>("th, td"),
    )) {
      cell.contentEditable = "false";
    }
    const wrap = this.editingTable.closest<HTMLElement>(".mdlab-table-wrap");
    if (wrap) {
      wrap.classList.remove("editing");
      this.syncTableToolbar(wrap);
    }
    this.editingTable = null;
    this.editingTableRange = null;
    this.editingTableOriginal = null;
    this.callbacks.onTableEditStateChange?.(false);
  }

  private commitTableEdit(): void {
    const table = this.editingTable;
    const range = this.editingTableRange;
    if (!table || !range) {
      return;
    }
    const markdown = tableToMarkdown(tableModelFromElement(table));
    this.endTableEdit();
    this.callbacks.onReplaceLines?.(range.startLine, range.endLine, markdown);
  }

  private cancelTableEdit(): void {
    const table = this.editingTable;
    const original = this.editingTableOriginal;
    if (!table || !original) {
      return;
    }
    this.endTableEdit();
    table.replaceWith(original);
    this.cachedAnchors = null;
  }

  isEditingTable(): boolean {
    return this.editingTable !== null;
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

    const kind = classifyImageSource(href);
    if ((kind === "relative" || kind === "abs-posix" || kind === "abs-win") && this.currentBaseDir) {
      const [filePart, hashPart] = href.split("#");
      if (filePart && /\.(md|markdown|mdx)$/i.test(filePart)) {
        const absPath =
          kind === "abs-posix" && this.currentProjectRoot
            ? resolveRelativePath(this.currentProjectRoot, filePart)
            : resolveRelativePath(this.currentBaseDir, filePart);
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
    const decoded = safeDecodeURIComponent(id);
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
    let low = 0;
    let high = anchors.length - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (anchors[mid].offsetTop <= top) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const prev = anchors[Math.max(0, high)];
    const cur = anchors[Math.min(anchors.length - 1, high + 1)];
    const spanPx = Math.max(1, cur.offsetTop - prev.offsetTop);
    const frac = Math.max(0, Math.min(1, (top - prev.offsetTop) / spanPx));
    return Math.round(prev.line + frac * (cur.line - prev.line));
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
    if (anchors.length === 1) {
      this.container.scrollTop = Math.max(0, anchors[0].offsetTop - 16);
      return;
    }
    let low = 1;
    let high = anchors.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (anchors[mid].line < line) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    const cur = anchors[low];
    if (line <= cur.line) {
      const prev = anchors[low - 1];
      const spanLines = Math.max(1, cur.line - prev.line);
      const frac = (line - prev.line) / spanLines;
      this.container.scrollTop = Math.max(0, prev.offsetTop + frac * (cur.offsetTop - prev.offsetTop) - 16);
      return;
    }
    const last = anchors[anchors.length - 1];
    this.container.scrollTop = Math.max(0, last.offsetTop - 16);
  }

  setWarnings(messages: string[]): void {
    this.warningsBanner.innerHTML = "";
    if (messages.length === 0) {
      this.warningsBanner.classList.add("hidden");
      return;
    }
    const title = document.createElement("div");
    title.className = "preview-warnings-title";
    title.textContent = `${messages.length} warning${messages.length === 1 ? "" : "s"}`;
    const list = document.createElement("ul");
    list.className = "preview-warnings-list";
    for (const msg of messages) {
      const li = document.createElement("li");
      li.textContent = msg;
      list.appendChild(li);
    }
    this.warningsBanner.append(title, list);
    this.warningsBanner.classList.remove("hidden");
  }

  private appendWarnings(messages: string[]): void {
    const existingList = this.warningsBanner.querySelector<HTMLUListElement>(".preview-warnings-list");
    const existing = existingList
      ? Array.from(existingList.querySelectorAll("li")).map((li) => li.textContent ?? "")
      : [];
    this.setWarnings([...existing, ...messages]);
  }

  showError(message: string): void {
    this.setWarnings([]);
    this.article.innerHTML = "";
    const box = document.createElement("div");
    box.className = "render-error-box";
    box.textContent = `Preview error: ${message}`;
    this.article.appendChild(box);
  }
}
