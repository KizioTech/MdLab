import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  ExportFormat,
  ExportItemOutcome,
  ExportProgressEvent,
  ExportSummary,
  PandocInfo,
  ProjectFileEntry,
  ProjectTree,
  SplitSection,
  TabDocument,
} from "../types";

export interface ExportModalCallbacks {
  onPrintToPdf: () => void;
  onOpenPrintPreview?: () => void;
  getRenderedHtml: () => string;
  getExtraCss?: () => string | null;
  onRefreshProject: () => Promise<void>;
}

interface BatchEntry {
  path: string;
  label: string;
  checked: boolean;
}

/**
 * Tabbed Export Studio modal supporting single-file export, folder-preserving batch export
 * with live progress, file merging with TOC generation, and H1/H2 splitting.
 */
export class ExportModal {
  private readonly backdrop: HTMLElement;
  private readonly callbacks: ExportModalCallbacks;

  private readonly tabBtns: Record<"single" | "batch" | "mergesplit", HTMLButtonElement>;
  private readonly panels: Record<"single" | "batch" | "mergesplit", HTMLElement>;

  private readonly pandocStatusEl: HTMLElement;
  private readonly singleFormatSelect: HTMLSelectElement;
  private readonly singleResultEl: HTMLElement;

  private readonly batchListEl: HTMLElement;
  private readonly batchFormatSelect: HTMLSelectElement;
  private readonly batchOutDirInput: HTMLInputElement;
  private readonly batchProgressBar: HTMLProgressElement;
  private readonly batchProgressText: HTMLElement;
  private readonly batchSummaryEl: HTMLElement;

  private readonly mergeListEl: HTMLElement;
  private readonly mergeTitleInput: HTMLInputElement;
  private readonly mergeTocCheck: HTMLInputElement;
  private readonly splitLevelSelect: HTMLSelectElement;
  private readonly mergeSplitResultEl: HTMLElement;

  private activeTab: TabDocument | null = null;
  private project: ProjectTree | null = null;
  private pandocInfo: PandocInfo | null = null;
  private batchEntries: BatchEntry[] = [];
  private mergeOrder: BatchEntry[] = [];
  private unlistenProgress: UnlistenFn | null = null;

  constructor(callbacks: ExportModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement("div");
    this.backdrop.className = "modal-backdrop hidden";
    this.backdrop.setAttribute("role", "dialog");
    this.backdrop.setAttribute("aria-modal", "true");
    this.backdrop.setAttribute("aria-label", "Export Markdown");

    const dialog = document.createElement("div");
    dialog.className = "settings-modal export-modal";

    const header = document.createElement("div");
    header.className = "settings-header";
    const h2 = document.createElement("h2");
    h2.textContent = "Export & Document Tools";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-btn";
    closeBtn.textContent = "×";
    closeBtn.title = "Close Export (Esc)";
    closeBtn.addEventListener("click", () => this.close());
    header.appendChild(h2);
    header.appendChild(closeBtn);

    const tabsRow = document.createElement("div");
    tabsRow.className = "settings-tabs";
    const makeTab = (key: "single" | "batch" | "mergesplit", label: string) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = key === "single" ? "settings-tab active" : "settings-tab";
      btn.textContent = label;
      btn.addEventListener("click", () => this.switchTab(key));
      tabsRow.appendChild(btn);
      return btn;
    };
    this.tabBtns = {
      single: makeTab("single", "Current File"),
      batch: makeTab("batch", "Batch Export"),
      mergesplit: makeTab("mergesplit", "Merge & Split"),
    };

    const body = document.createElement("div");
    body.className = "settings-body";

    this.pandocStatusEl = document.createElement("div");
    this.pandocStatusEl.className = "tex-detect-box";
    body.appendChild(this.pandocStatusEl);

    // --- SINGLE FILE PANEL ---
    const singlePanel = document.createElement("div");
    singlePanel.className = "settings-panel";

    const sfField = document.createElement("label");
    sfField.className = "settings-field";
    sfField.innerHTML = "<span>Output format</span>";
    this.singleFormatSelect = document.createElement("select");
    this.singleFormatSelect.className = "settings-input";
    this.singleFormatSelect.innerHTML = `
      <option value="html">HTML (Standalone — inlined CSS & math)</option>
      <option value="pdf">PDF (Pandoc when installed, or Built-in Print to PDF)</option>
      <option value="docx">DOCX (Word document via Pandoc)</option>
      <option value="stripped_md">Plain Markdown (YAML front matter stripped)</option>
    `;
    sfField.appendChild(this.singleFormatSelect);

    const singleBtnRow = document.createElement("div");
    singleBtnRow.className = "settings-inline-actions";
    const exportOneBtn = document.createElement("button");
    exportOneBtn.type = "button";
    exportOneBtn.className = "tb-btn primary-btn";
    exportOneBtn.textContent = "Export Current File…";
    exportOneBtn.addEventListener("click", () => void this.handleSingleExport());
    singleBtnRow.appendChild(exportOneBtn);

    const printPreviewBtn = document.createElement("button");
    printPreviewBtn.type = "button";
    printPreviewBtn.className = "tb-btn";
    printPreviewBtn.textContent = "Print Preview…";
    printPreviewBtn.addEventListener("click", () => {
      this.close();
      this.callbacks.onOpenPrintPreview?.();
    });
    singleBtnRow.appendChild(printPreviewBtn);

    this.singleResultEl = document.createElement("div");
    this.singleResultEl.className = "export-summary-box hidden";

    singlePanel.appendChild(sfField);
    singlePanel.appendChild(singleBtnRow);
    singlePanel.appendChild(this.singleResultEl);

    // --- BATCH EXPORT PANEL ---
    const batchPanel = document.createElement("div");
    batchPanel.className = "settings-panel hidden";

    const batchHead = document.createElement("div");
    batchHead.className = "settings-section-head";
    const batchTitle = document.createElement("h3");
    batchTitle.textContent = "Select Files to Batch Export";
    const batchPickBtns = document.createElement("div");
    batchPickBtns.className = "settings-inline-actions";

    const addFilesBtn = document.createElement("button");
    addFilesBtn.type = "button";
    addFilesBtn.className = "tb-btn";
    addFilesBtn.textContent = "+ Add Files…";
    addFilesBtn.addEventListener("click", () => void this.pickExtraFiles());

    const selectAllBtn = document.createElement("button");
    selectAllBtn.type = "button";
    selectAllBtn.className = "tb-btn";
    selectAllBtn.textContent = "All";
    selectAllBtn.addEventListener("click", () => {
      this.batchEntries.forEach((e) => (e.checked = true));
      this.renderBatchList();
    });

    const clearSelBtn = document.createElement("button");
    clearSelBtn.type = "button";
    clearSelBtn.className = "tb-btn";
    clearSelBtn.textContent = "None";
    clearSelBtn.addEventListener("click", () => {
      this.batchEntries.forEach((e) => (e.checked = false));
      this.renderBatchList();
    });

    batchPickBtns.appendChild(addFilesBtn);
    batchPickBtns.appendChild(selectAllBtn);
    batchPickBtns.appendChild(clearSelBtn);
    batchHead.appendChild(batchTitle);
    batchHead.appendChild(batchPickBtns);

    this.batchListEl = document.createElement("div");
    this.batchListEl.className = "export-file-list";

    const batchOpts = document.createElement("div");
    batchOpts.className = "settings-grid-2";

    const bfField = document.createElement("label");
    bfField.className = "settings-field";
    bfField.innerHTML = "<span>Batch format</span>";
    this.batchFormatSelect = document.createElement("select");
    this.batchFormatSelect.className = "settings-input";
    this.batchFormatSelect.innerHTML = `
      <option value="html">Standalone HTML</option>
      <option value="stripped_md">Stripped Markdown (.md)</option>
      <option value="docx">DOCX (via Pandoc)</option>
      <option value="pdf">PDF (via Pandoc)</option>
    `;
    bfField.appendChild(this.batchFormatSelect);

    const outDirField = document.createElement("label");
    outDirField.className = "settings-field";
    outDirField.innerHTML = "<span>Output directory (preserves folder tree)</span>";
    const outDirRow = document.createElement("div");
    outDirRow.className = "export-path-row";
    this.batchOutDirInput = document.createElement("input");
    this.batchOutDirInput.type = "text";
    this.batchOutDirInput.className = "settings-input";
    this.batchOutDirInput.placeholder = "Choose destination folder…";
    const browseOutBtn = document.createElement("button");
    browseOutBtn.type = "button";
    browseOutBtn.className = "tb-btn";
    browseOutBtn.textContent = "Browse…";
    browseOutBtn.addEventListener("click", async () => {
      const dir = await open({ directory: true, multiple: false });
      if (dir && !Array.isArray(dir)) {
        this.batchOutDirInput.value = dir;
      }
    });
    outDirRow.appendChild(this.batchOutDirInput);
    outDirRow.appendChild(browseOutBtn);
    outDirField.appendChild(outDirRow);

    batchOpts.appendChild(bfField);
    batchOpts.appendChild(outDirField);

    const batchRunRow = document.createElement("div");
    batchRunRow.className = "export-progress-wrap";
    const runBatchBtn = document.createElement("button");
    runBatchBtn.type = "button";
    runBatchBtn.className = "tb-btn primary-btn";
    runBatchBtn.textContent = "Start Batch Export";
    runBatchBtn.addEventListener("click", () => void this.handleBatchExport(runBatchBtn));

    this.batchProgressBar = document.createElement("progress");
    this.batchProgressBar.className = "export-progress hidden";
    this.batchProgressBar.value = 0;
    this.batchProgressBar.max = 1;

    this.batchProgressText = document.createElement("span");
    this.batchProgressText.className = "settings-hint";

    batchRunRow.appendChild(runBatchBtn);
    batchRunRow.appendChild(this.batchProgressBar);
    batchRunRow.appendChild(this.batchProgressText);

    this.batchSummaryEl = document.createElement("div");
    this.batchSummaryEl.className = "export-summary-box hidden";

    batchPanel.appendChild(batchHead);
    batchPanel.appendChild(this.batchListEl);
    batchPanel.appendChild(batchOpts);
    batchPanel.appendChild(batchRunRow);
    batchPanel.appendChild(this.batchSummaryEl);

    // --- MERGE & SPLIT PANEL ---
    const msPanel = document.createElement("div");
    msPanel.className = "settings-panel hidden";

    const mergeSec = document.createElement("section");
    mergeSec.className = "settings-section";
    mergeSec.innerHTML = "<h3>Merge Selected Files into One Document</h3>";

    const mergeGrid = document.createElement("div");
    mergeGrid.className = "settings-grid-2";
    const mTitleField = document.createElement("label");
    mTitleField.className = "settings-field";
    mTitleField.innerHTML = "<span>Merged document title</span>";
    this.mergeTitleInput = document.createElement("input");
    this.mergeTitleInput.type = "text";
    this.mergeTitleInput.className = "settings-input";
    this.mergeTitleInput.value = "Combined Notes";
    mTitleField.appendChild(this.mergeTitleInput);

    const mTocField = document.createElement("label");
    mTocField.className = "export-check-row";
    this.mergeTocCheck = document.createElement("input");
    this.mergeTocCheck.type = "checkbox";
    this.mergeTocCheck.checked = true;
    const mTocSpan = document.createElement("span");
    mTocSpan.textContent = "Generate Table of Contents";
    mTocField.appendChild(this.mergeTocCheck);
    mTocField.appendChild(mTocSpan);

    mergeGrid.appendChild(mTitleField);
    mergeGrid.appendChild(mTocField);

    this.mergeListEl = document.createElement("div");
    this.mergeListEl.className = "export-file-list export-merge-list";

    const mergeBtn = document.createElement("button");
    mergeBtn.type = "button";
    mergeBtn.className = "tb-btn primary-btn";
    mergeBtn.textContent = "Merge Selected Files…";
    mergeBtn.addEventListener("click", () => void this.handleMergeExport());

    mergeSec.appendChild(mergeGrid);
    mergeSec.appendChild(this.mergeListEl);
    mergeSec.appendChild(mergeBtn);

    const splitSec = document.createElement("section");
    splitSec.className = "settings-section";
    splitSec.innerHTML = "<h3>Split Current File by Heading</h3>";

    const splitRow = document.createElement("div");
    splitRow.className = "settings-inline-actions";
    this.splitLevelSelect = document.createElement("select");
    this.splitLevelSelect.className = "settings-input";
    this.splitLevelSelect.innerHTML = `
      <option value="1">Split at each H1 (# Heading)</option>
      <option value="2">Split at each H2 (## Heading)</option>
    `;
    const splitBtn = document.createElement("button");
    splitBtn.type = "button";
    splitBtn.className = "tb-btn";
    splitBtn.textContent = "Split Current File into Folder…";
    splitBtn.addEventListener("click", () => void this.handleSplitExport());

    splitRow.appendChild(this.splitLevelSelect);
    splitRow.appendChild(splitBtn);
    splitSec.appendChild(splitRow);

    this.mergeSplitResultEl = document.createElement("div");
    this.mergeSplitResultEl.className = "export-summary-box hidden";

    msPanel.appendChild(mergeSec);
    msPanel.appendChild(splitSec);
    msPanel.appendChild(this.mergeSplitResultEl);

    this.panels = {
      single: singlePanel,
      batch: batchPanel,
      mergesplit: msPanel,
    };

    body.appendChild(singlePanel);
    body.appendChild(batchPanel);
    body.appendChild(msPanel);

    const footer = document.createElement("div");
    footer.className = "settings-footer";
    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "tb-btn";
    doneBtn.textContent = "Close";
    doneBtn.addEventListener("click", () => this.close());
    footer.appendChild(doneBtn);

    dialog.appendChild(header);
    dialog.appendChild(tabsRow);
    dialog.appendChild(body);
    dialog.appendChild(footer);
    this.backdrop.appendChild(dialog);
    document.body.appendChild(this.backdrop);

    this.backdrop.addEventListener("mousedown", (e) => {
      if (e.target === this.backdrop) {
        this.close();
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.isOpen()) {
        e.preventDefault();
        this.close();
      }
    });
  }

  async open(params: {
    activeTab: TabDocument | null;
    project: ProjectTree | null;
    openTabs: TabDocument[];
  }): Promise<void> {
    this.activeTab = params.activeTab;
    this.project = params.project;
    this.singleResultEl.classList.add("hidden");
    this.batchSummaryEl.classList.add("hidden");
    this.mergeSplitResultEl.classList.add("hidden");
    this.batchProgressBar.classList.add("hidden");
    this.batchProgressText.textContent = "";

    const entries: BatchEntry[] = [];
    if (params.project) {
      for (const f of params.project.files as ProjectFileEntry[]) {
        entries.push({ path: f.path, label: f.relativePath, checked: true });
      }
    } else {
      for (const t of params.openTabs) {
        if (t.path) {
          entries.push({ path: t.path, label: t.name, checked: true });
        }
      }
    }

    this.batchEntries = entries;
    this.mergeOrder = entries.map((e) => ({ ...e }));
    this.renderBatchList();
    this.renderMergeList();

    this.pandocStatusEl.textContent = "Checking Pandoc installation…";
    this.backdrop.classList.remove("hidden");

    try {
      this.pandocInfo = await invoke<PandocInfo>("get_pandoc_info");
      this.renderPandocBanner();
    } catch {
      this.pandocStatusEl.textContent = "Could not probe pandoc; built-in HTML and Print-to-PDF are ready.";
    }
  }

  close(): void {
    this.backdrop.classList.add("hidden");
    if (this.unlistenProgress) {
      this.unlistenProgress();
      this.unlistenProgress = null;
    }
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains("hidden");
  }

  private switchTab(tab: "single" | "batch" | "mergesplit"): void {
    for (const key of ["single", "batch", "mergesplit"] as const) {
      this.tabBtns[key].classList.toggle("active", key === tab);
      this.panels[key].classList.toggle("hidden", key !== tab);
    }
  }

  private renderPandocBanner(): void {
    if (!this.pandocInfo) {
      return;
    }
    if (this.pandocInfo.available) {
      const pdfMsg = this.pandocInfo.pdfEngine
        ? `PDF engine: ${this.pandocInfo.pdfEngine}`
        : "No PDF engine found (PDF falls back to Print-to-PDF)";
      this.pandocStatusEl.innerHTML = "";
      const ok = document.createElement("div");
      ok.className = "tex-status-ok";
      ok.textContent = `${this.pandocInfo.version ?? "Pandoc detected"} · ${pdfMsg}`;
      this.pandocStatusEl.appendChild(ok);
    } else {
      this.pandocStatusEl.innerHTML = "";
      const info = document.createElement("div");
      info.className = "tex-status-none";
      info.textContent =
        "Pandoc not detected: built-in standalone HTML, stripped Markdown, and Print-to-PDF are available. DOCX and batch PDF require pandoc.";
      this.pandocStatusEl.appendChild(info);
    }
  }

  private async pickExtraFiles(): Promise<void> {
    const selected = await open({
      multiple: true,
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "mdx"] }],
    });
    if (!selected) {
      return;
    }
    const paths = Array.isArray(selected) ? selected : [selected];
    const existing = new Set(this.batchEntries.map((e) => e.path.toLowerCase()));
    for (const p of paths) {
      if (!existing.has(p.toLowerCase())) {
        const name = p.split(/[\\/]/).pop() ?? p;
        this.batchEntries.push({ path: p, label: name, checked: true });
        this.mergeOrder.push({ path: p, label: name, checked: true });
      }
    }
    this.renderBatchList();
    this.renderMergeList();
  }

  private renderBatchList(): void {
    this.batchListEl.innerHTML = "";
    if (this.batchEntries.length === 0) {
      this.batchListEl.innerHTML = '<div class="toc-empty">No project files loaded. Use "+ Add Files…" or open a folder.</div>';
      return;
    }
    for (const entry of this.batchEntries) {
      const row = document.createElement("label");
      row.className = "export-check-item";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = entry.checked;
      cb.addEventListener("change", () => {
        entry.checked = cb.checked;
      });
      const span = document.createElement("span");
      span.textContent = entry.label;
      span.title = entry.path;
      row.appendChild(cb);
      row.appendChild(span);
      this.batchListEl.appendChild(row);
    }
  }

  private renderMergeList(): void {
    this.mergeListEl.innerHTML = "";
    if (this.mergeOrder.length === 0) {
      this.mergeListEl.innerHTML = '<div class="toc-empty">No files available to merge.</div>';
      return;
    }
    this.mergeOrder.forEach((entry, idx) => {
      const row = document.createElement("div");
      row.className = "export-merge-item";

      const left = document.createElement("label");
      left.className = "export-check-item";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = entry.checked;
      cb.addEventListener("change", () => {
        entry.checked = cb.checked;
      });
      const span = document.createElement("span");
      span.textContent = `${idx + 1}. ${entry.label}`;
      left.appendChild(cb);
      left.appendChild(span);

      const btns = document.createElement("div");
      btns.className = "settings-inline-actions";
      const up = document.createElement("button");
      up.type = "button";
      up.className = "icon-btn";
      up.textContent = "↑";
      up.disabled = idx === 0;
      up.addEventListener("click", () => {
        [this.mergeOrder[idx - 1], this.mergeOrder[idx]] = [this.mergeOrder[idx], this.mergeOrder[idx - 1]];
        this.renderMergeList();
      });
      const down = document.createElement("button");
      down.type = "button";
      down.className = "icon-btn";
      down.textContent = "↓";
      down.disabled = idx === this.mergeOrder.length - 1;
      down.addEventListener("click", () => {
        [this.mergeOrder[idx + 1], this.mergeOrder[idx]] = [this.mergeOrder[idx], this.mergeOrder[idx + 1]];
        this.renderMergeList();
      });
      btns.appendChild(up);
      btns.appendChild(down);

      row.appendChild(left);
      row.appendChild(btns);
      this.mergeListEl.appendChild(row);
    });
  }

  private async handleSingleExport(): Promise<void> {
    if (!this.activeTab) {
      this.showOutcome(this.singleResultEl, {
        source: "None",
        output: null,
        status: "failed",
        message: "No active document to export.",
      });
      return;
    }

    const format = this.singleFormatSelect.value as ExportFormat;

    // Fallback to built-in Print-to-PDF if pandoc or PDF engine is unavailable
    if (format === "pdf" && (!this.pandocInfo?.available || !this.pandocInfo.pdfEngine)) {
      this.close();
      this.callbacks.onPrintToPdf();
      return;
    }

    const extMap: Record<ExportFormat, { ext: string; name: string }> = {
      html: { ext: "html", name: "HTML Document" },
      pdf: { ext: "pdf", name: "PDF Document" },
      docx: { ext: "docx", name: "Word Document" },
      stripped_md: { ext: "md", name: "Markdown" },
    };

    const baseName = this.activeTab.name.replace(/\.(md|markdown|mdx)$/i, "");
    const suffix = format === "stripped_md" ? "-plain" : "";
    const target = await save({
      defaultPath: `${baseName}${suffix}.${extMap[format].ext}`,
      filters: [{ name: extMap[format].name, extensions: [extMap[format].ext] }],
    });
    if (!target) {
      return;
    }

    try {
      const outcome = await invoke<ExportItemOutcome>("export_single", {
        req: {
          title: baseName,
          markdown: this.activeTab.content,
          renderedBodyHtml: format === "html" ? this.callbacks.getRenderedHtml() : null,
          sourcePath: this.activeTab.path,
          outputPath: target,
          format,
          extraCss: this.callbacks.getExtraCss?.() ?? null,
        },
      });
      this.showOutcome(this.singleResultEl, outcome);
    } catch (err) {
      this.showOutcome(this.singleResultEl, {
        source: this.activeTab.name,
        output: null,
        status: "failed",
        message: String(err),
      });
    }
  }

  private async handleBatchExport(runBtn: HTMLButtonElement): Promise<void> {
    const selectedFiles = this.batchEntries.filter((e) => e.checked).map((e) => e.path);
    const outputDir = this.batchOutDirInput.value.trim();

    if (selectedFiles.length === 0) {
      this.batchSummaryEl.textContent = "Select at least one file to export.";
      this.batchSummaryEl.classList.remove("hidden");
      return;
    }
    if (!outputDir) {
      this.batchSummaryEl.textContent = "Choose an output directory first.";
      this.batchSummaryEl.classList.remove("hidden");
      return;
    }

    runBtn.disabled = true;
    this.batchProgressBar.classList.remove("hidden");
    this.batchProgressBar.value = 0;
    this.batchProgressBar.max = selectedFiles.length;
    this.batchProgressText.textContent = `0 / ${selectedFiles.length}`;
    this.batchSummaryEl.classList.add("hidden");

    if (this.unlistenProgress) {
      this.unlistenProgress();
    }
    this.unlistenProgress = await listen<ExportProgressEvent>("export:progress", (ev) => {
      this.batchProgressBar.max = ev.payload.total;
      this.batchProgressBar.value = ev.payload.current;
      this.batchProgressText.textContent = `${ev.payload.current} / ${ev.payload.total}: ${ev.payload.fileName}`;
    });

    try {
      const summary = await invoke<ExportSummary>("export_batch", {
        req: {
          files: selectedFiles,
          baseRoot: this.project?.rootPath ?? null,
          outputDir,
          format: this.batchFormatSelect.value as ExportFormat,
          extraCss: this.callbacks.getExtraCss?.() ?? null,
        },
      });
      this.renderBatchSummary(summary);
    } catch (err) {
      this.batchSummaryEl.textContent = `Batch export failed: ${String(err)}`;
      this.batchSummaryEl.classList.remove("hidden");
    } finally {
      runBtn.disabled = false;
      if (this.unlistenProgress) {
        this.unlistenProgress();
        this.unlistenProgress = null;
      }
    }
  }

  private async handleMergeExport(): Promise<void> {
    const selected = this.mergeOrder.filter((e) => e.checked).map((e) => e.path);
    if (selected.length < 2) {
      this.showOutcome(this.mergeSplitResultEl, {
        source: "Merge",
        output: null,
        status: "failed",
        message: "Select at least 2 files to merge.",
      });
      return;
    }

    const target = await save({
      defaultPath: "merged.md",
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (!target) {
      return;
    }

    try {
      const outcome = await invoke<ExportItemOutcome>("merge_markdown_docs", {
        files: selected,
        outputPath: target,
        title: this.mergeTitleInput.value.trim() || "Merged Document",
        includeToc: this.mergeTocCheck.checked,
      });
      this.showOutcome(this.mergeSplitResultEl, outcome);
      await this.callbacks.onRefreshProject();
    } catch (err) {
      this.showOutcome(this.mergeSplitResultEl, {
        source: "Merge",
        output: null,
        status: "failed",
        message: String(err),
      });
    }
  }

  private async handleSplitExport(): Promise<void> {
    if (!this.activeTab) {
      this.showOutcome(this.mergeSplitResultEl, {
        source: "Split",
        output: null,
        status: "failed",
        message: "No active document to split.",
      });
      return;
    }

    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) {
      return;
    }

    try {
      const sections = await invoke<SplitSection[]>("split_markdown_doc", {
        source: this.activeTab.content,
        splitLevel: Number(this.splitLevelSelect.value),
        outputDir: dir,
      });
      this.mergeSplitResultEl.innerHTML = "";
      const head = document.createElement("div");
      head.className = "tex-status-ok";
      head.textContent = `Split into ${sections.length} file(s) in ${dir}:`;
      this.mergeSplitResultEl.appendChild(head);
      const list = document.createElement("ul");
      list.className = "export-result-list";
      for (const s of sections) {
        const li = document.createElement("li");
        li.textContent = `${s.fileName} — ${s.title}`;
        list.appendChild(li);
      }
      this.mergeSplitResultEl.appendChild(list);
      this.mergeSplitResultEl.classList.remove("hidden");
      await this.callbacks.onRefreshProject();
    } catch (err) {
      this.showOutcome(this.mergeSplitResultEl, {
        source: this.activeTab.name,
        output: null,
        status: "failed",
        message: String(err),
      });
    }
  }

  private showOutcome(container: HTMLElement, outcome: ExportItemOutcome): void {
    container.innerHTML = "";
    const status = document.createElement("div");
    status.className =
      outcome.status === "succeeded"
        ? "tex-status-ok"
        : outcome.status === "skipped"
          ? "export-warn-text"
          : "export-err-text";
    status.textContent = `${outcome.status.toUpperCase()}: ${outcome.message}`;
    container.appendChild(status);
    if (outcome.output) {
      const pathEl = document.createElement("div");
      pathEl.className = "settings-path";
      pathEl.textContent = outcome.output;
      container.appendChild(pathEl);
    }
    container.classList.remove("hidden");
  }

  private renderBatchSummary(summary: ExportSummary): void {
    this.batchSummaryEl.innerHTML = "";
    const head = document.createElement("div");
    head.className = summary.failed > 0 ? "export-warn-text" : "tex-status-ok";
    head.textContent = `Finished ${summary.total} file(s) — Succeeded: ${summary.succeeded}, Skipped: ${summary.skipped}, Failed: ${summary.failed}`;
    this.batchSummaryEl.appendChild(head);

    const list = document.createElement("ul");
    list.className = "export-result-list";
    for (const item of summary.items) {
      const li = document.createElement("li");
      li.className = `export-item-${item.status}`;
      const name = item.source.split(/[\\/]/).pop() ?? item.source;
      li.textContent = `[${item.status}] ${name}: ${item.message}`;
      list.appendChild(li);
    }
    this.batchSummaryEl.appendChild(list);
    this.batchSummaryEl.classList.remove("hidden");
  }
}
