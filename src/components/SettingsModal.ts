import type {
  AppSettings,
  BuiltinMathEngine,
  FontFamilyChoice,
  LayoutPreset,
  LintRuleConfig,
  MathEngineMode,
  RawHtmlPolicy,
  TexDetectionResult,
  ThemeColorOverrides,
  ThemeId,
} from "../types";
import { THEME_OPTIONS, resolveThemeId } from "../themes/themeManager";
import { ModalShell, dialogButton } from "./ModalShell";

export type SettingsSection =
  | "appearance"
  | "editor"
  | "preview"
  | "math"
  | "files"
  | "export"
  | "shortcuts";

export interface SettingsPatch {
  mathEngine: MathEngineMode;
  builtinMathEngine: BuiltinMathEngine;
  macros: string;
  preamble: string;
  scope: "project" | "global";
  theme: ThemeId;
  layoutPreset: LayoutPreset;
  fontFamily: FontFamilyChoice;
  editorFontSize: number;
  previewFontSize: number;
  lineHeight: number;
  contentWidth: number;
  autosave: boolean;
  showStartScreen: boolean;
  loadRemoteImages: boolean;
  rawHtmlPolicy: RawHtmlPolicy;
  lintRules: LintRuleConfig;
  previewStylesheet: string;
  printStylesheet: string;
  resolvedThemeKey: string;
  themeOverrides: ThemeColorOverrides;
}

export interface SettingsPreviewPatch {
  theme: ThemeId;
  fontFamily: FontFamilyChoice;
  editorFontSize: number;
  previewFontSize: number;
  lineHeight: number;
  contentWidth: number;
  loadRemoteImages: boolean;
  rawHtmlPolicy: RawHtmlPolicy;
}

export interface SettingsModalCallbacks {
  onApplySettings: (patch: SettingsPatch) => void;
  onPreviewSettings: (patch: SettingsPreviewPatch) => void;
  onCancelPreview: () => void;
  onRescanTex: () => Promise<TexDetectionResult>;
  onClearTexCache: () => Promise<number>;
  onOpenSettingsFolder: () => void;
  onOpenDefaultApps: () => void;
  onOpenExport: () => void;
}

interface SectionDef {
  id: SettingsSection;
  label: string;
  icon: string;
}

const SECTIONS: SectionDef[] = [
  {
    id: "appearance",
    label: "Appearance",
    icon: '<circle cx="10" cy="10" r="6.5"/><path d="M10 3.5a6.5 6.5 0 0 0 0 13V3.5z" fill="currentColor" stroke="none"/>',
  },
  {
    id: "editor",
    label: "Editor",
    icon: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M6 7.5h5M6 10.5h8M6 13.5h6"/>',
  },
  {
    id: "preview",
    label: "Preview",
    icon: '<path d="M2.5 10s2.6-4 7.5-4 7.5 4 7.5 4-2.6 4-7.5 4-7.5-4-7.5-4z"/><circle cx="10" cy="10" r="2"/>',
  },
  {
    id: "math",
    label: "Math & LaTeX",
    icon: '<path d="M13 4H6l3.4 6L6 16h7"/><path d="M14.5 4.5h2M14.5 15.5h2"/>',
  },
  {
    id: "files",
    label: "Files",
    icon: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H9l1.6 1.8h4A1.5 1.5 0 0 1 16 7.3v7.2a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5v-9z"/>',
  },
  {
    id: "export",
    label: "Export",
    icon: '<path d="M10 13V4M6.5 7.5 10 4l3.5 3.5"/><path d="M4 13v2.5A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5V13"/>',
  },
  {
    id: "shortcuts",
    label: "Shortcuts",
    icon: '<rect x="2.5" y="5" width="15" height="10" rx="2"/><path d="M5 8h1M8 8h1M11 8h1M14 8h1M6 11h1M9 11h1M12 11h1M8 13.5h4"/>',
  },
];

const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: "Ctrl+,", action: "Open Settings" },
  { keys: "Ctrl+N", action: "New file" },
  { keys: "Ctrl+O", action: "Open file" },
  { keys: "Ctrl+Shift+O", action: "Open folder" },
  { keys: "Ctrl+S", action: "Save file (Shift for Save As)" },
  { keys: "Ctrl+P", action: "Quick Switcher" },
  { keys: "Ctrl+E", action: "Export Studio" },
  { keys: "Ctrl+F / Ctrl+H", action: "Find / Find & Replace" },
  { keys: "Ctrl+K", action: "Insert link" },
  { keys: "Ctrl+Shift+T", action: "Insert table" },
  { keys: "Ctrl+1 / 2 / 3", action: "Code / Split / Preview mode" },
  { keys: "Ctrl+B", action: "Toggle project sidebar" },
  { keys: "Ctrl+Shift+L", action: "Toggle outline" },
  { keys: "Ctrl+W", action: "Close tab" },
];

/**
 * Two-pane preferences window: category navigation, searchable rows, live
 * theme/typography preview, and per-section reset. App Info lives in its own
 * modal (see AppInfoModal).
 */
export class SettingsModal {
  private readonly shell: ModalShell;
  private readonly nav = new Map<SettingsSection, HTMLButtonElement>();
  private readonly panels = new Map<SettingsSection, HTMLElement>();
  private readonly searchInput: HTMLInputElement;
  private readonly content: HTMLElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly callbacks: SettingsModalCallbacks;

  // Appearance inputs
  private readonly themeSelect: HTMLSelectElement;
  private readonly presetSelect: HTMLSelectElement;
  private readonly colorInputs: Record<keyof ThemeColorOverrides, HTMLInputElement>;

  // Editor inputs
  private readonly autosaveInput: HTMLInputElement;
  private readonly editorSizeInput: HTMLInputElement;
  private readonly lintH1Input: HTMLInputElement;
  private readonly lintSkippedHeadingInput: HTMLInputElement;
  private readonly lintMissingDescInput: HTMLInputElement;
  private readonly lintOrphanSolutionInput: HTMLInputElement;

  // Preview inputs
  private readonly fontSelect: HTMLSelectElement;
  private readonly previewSizeInput: HTMLInputElement;
  private readonly lineHeightInput: HTMLInputElement;
  private readonly contentWidthInput: HTMLInputElement;
  private readonly loadRemoteInput: HTMLInputElement;
  private readonly rawHtmlPolicySelect: HTMLSelectElement;
  private readonly previewCssInput: HTMLInputElement;
  private readonly printCssInput: HTMLInputElement;

  // Math inputs
  private readonly engineSelect: HTMLSelectElement;
  private readonly builtinSelect: HTMLSelectElement;
  private readonly scopeBadge: HTMLElement;
  private readonly macrosArea: HTMLTextAreaElement;
  private readonly preambleArea: HTMLTextAreaElement;
  private readonly detectionList: HTMLElement;
  private readonly cacheStatusEl: HTMLElement;

  // Files / export
  private readonly showStartScreenInput: HTMLInputElement;
  private readonly settingsPathEl: HTMLElement;
  private readonly openFolderButton: HTMLButtonElement;
  private readonly openExportButton: HTMLButtonElement;

  private activeSection: SettingsSection = "appearance";
  private activeScope: "project" | "global" = "global";
  private currentOverridesMap: Record<string, ThemeColorOverrides> = {};
  private suppressPreview = false;
  private applied = false;

  constructor(callbacks: SettingsModalCallbacks) {
    this.callbacks = callbacks;

    this.shell = new ModalShell({
      ariaLabel: "Settings",
      className: "settings-modal",
      onClose: () => {
        if (!this.applied) {
          this.callbacks.onCancelPreview();
        }
      },
    });

    const searchWrap = document.createElement("div");
    searchWrap.className = "settings-search-wrap";
    const searchIcon = document.createElement("span");
    searchIcon.className = "settings-search-icon";
    searchIcon.textContent = "⌕";
    this.searchInput = document.createElement("input");
    this.searchInput.type = "search";
    this.searchInput.className = "settings-search";
    this.searchInput.placeholder = "Search settings…";
    this.searchInput.setAttribute("aria-label", "Search settings");
    this.searchInput.addEventListener("input", () => this.applyFilter(this.searchInput.value));
    searchWrap.append(searchIcon, this.searchInput);

    const layout = document.createElement("div");
    layout.className = "settings-layout";

    const nav = document.createElement("nav");
    nav.className = "settings-nav";
    nav.setAttribute("aria-label", "Settings categories");
    for (const section of SECTIONS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "settings-nav-item";
      button.dataset.section = section.id;

      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 20 20");
      svg.setAttribute("width", "15");
      svg.setAttribute("height", "15");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.5");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.innerHTML = section.icon;

      const label = document.createElement("span");
      label.textContent = section.label;
      button.append(svg, label);
      button.addEventListener("click", () => this.showSection(section.id));
      nav.appendChild(button);
      this.nav.set(section.id, button);
    }

    this.content = document.createElement("div");
    this.content.className = "settings-content";

    // --- APPEARANCE ---
    const appearance = this.makePanel("appearance", "Appearance");
    const themeRow = document.createElement("div");
    themeRow.className = "settings-group";
    this.themeSelect = this.select(
      THEME_OPTIONS.map((option) => ({ value: option.id, label: option.label })),
    );
    this.themeSelect.addEventListener("change", () => {
      this.populateThemeColorPickers();
      this.queuePreview();
    });
    this.presetSelect = this.select([
      { value: "developer", label: "Developer (split + tree + outline)" },
      { value: "writer", label: "Writer (centred preview)" },
      { value: "reader", label: "Reader (preview + outline)" },
      { value: "dashboard", label: "Dashboard (project cards)" },
    ]);
    this.presetSelect.addEventListener("change", () => this.queuePreview());
    this.addRow(
      themeRow,
      "Color theme",
      "System follows the OS light/dark preference.",
      this.themeSelect,
    );
    this.addRow(
      themeRow,
      "Layout preset",
      "Presets rearrange panes and typography for the task at hand.",
      this.presetSelect,
    );
    appearance.appendChild(themeRow);

    const colorBlock = document.createElement("section");
    colorBlock.className = "settings-row settings-row-block";
    const colorHead = document.createElement("div");
    colorHead.className = "settings-row-head";
    const colorLabel = document.createElement("div");
    colorLabel.className = "settings-row-text";
    const colorTitle = document.createElement("span");
    colorTitle.className = "settings-row-label";
    colorTitle.textContent = "Per-theme colors";
    const colorDesc = document.createElement("span");
    colorDesc.className = "settings-row-desc";
    colorDesc.textContent = "Override heading, callout, and code block colors for the selected theme.";
    colorLabel.append(colorTitle, colorDesc);
    const resetColors = dialogButton("Reset theme colors");
    resetColors.addEventListener("click", () => this.resetCurrentThemeColors());
    colorHead.append(colorLabel, resetColors);
    colorBlock.appendChild(colorHead);

    const colorGrid = document.createElement("div");
    colorGrid.className = "color-override-grid";
    const makeColorField = (key: keyof ThemeColorOverrides, label: string): HTMLInputElement => {
      const wrap = document.createElement("label");
      wrap.className = "color-chip-field";
      const input = document.createElement("input");
      input.type = "color";
      input.dataset.overrideKey = key;
      const span = document.createElement("span");
      span.textContent = label;
      wrap.append(input, span);
      colorGrid.appendChild(wrap);
      input.addEventListener("input", () => {
        input.dataset.dirty = "true";
      });
      return input;
    };
    this.colorInputs = {
      heading1: makeColorField("heading1", "H1"),
      heading2: makeColorField("heading2", "H2"),
      heading3: makeColorField("heading3", "H3"),
      heading4: makeColorField("heading4", "H4"),
      heading5: makeColorField("heading5", "H5"),
      heading6: makeColorField("heading6", "H6"),
      codeBlockBg: makeColorField("codeBlockBg", "Code block"),
      calloutNote: makeColorField("calloutNote", "Note callout"),
      calloutWarning: makeColorField("calloutWarning", "Warning callout"),
    };
    colorBlock.appendChild(colorGrid);
    appearance.appendChild(colorBlock);

    // --- EDITOR ---
    const editor = this.makePanel("editor", "Editor");
    const editorRow = document.createElement("div");
    editorRow.className = "settings-group";
    this.autosaveInput = document.createElement("input");
    this.autosaveInput.type = "checkbox";
    this.autosaveInput.addEventListener("change", () => this.queuePreview());
    this.addRow(
      editorRow,
      "AutoSave",
      "Write changes to disk about a second after typing stops.",
      this.autosaveInput,
    );
    this.editorSizeInput = this.numberInput(11, 24, 1);
    this.editorSizeInput.addEventListener("input", () => this.queuePreview());
    this.addRow(
      editorRow,
      "Editor font size",
      "Measured in pixels. CodeMirror inherits this size.",
      this.sizeControl(this.editorSizeInput, "px"),
    );

    const lintGroup = document.createElement("div");
    lintGroup.className = "settings-group";
    const makeCheckbox = (): HTMLInputElement => {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      return cb;
    };
    this.lintH1Input = makeCheckbox();
    this.addRow(
      lintGroup,
      "Lint: H1 inside body",
      "Warn when an H1 (`#`) heading appears in the Markdown body.",
      this.lintH1Input,
    );
    this.lintSkippedHeadingInput = makeCheckbox();
    this.addRow(
      lintGroup,
      "Lint: Skipped heading levels",
      "Warn when headings skip levels (for example H2 directly to H4).",
      this.lintSkippedHeadingInput,
    );
    this.lintMissingDescInput = makeCheckbox();
    this.addRow(
      lintGroup,
      "Lint: Missing description",
      "Warn when front matter omits a non-empty description.",
      this.lintMissingDescInput,
    );
    this.lintOrphanSolutionInput = makeCheckbox();
    this.addRow(
      lintGroup,
      "Lint: SOLUTION without QUESTION",
      "Warn when a [!SOLUTION] callout has no preceding [!QUESTION].",
      this.lintOrphanSolutionInput,
    );
    editor.append(editorRow, lintGroup);

    // --- PREVIEW ---
    const preview = this.makePanel("preview", "Preview");
    const previewRow = document.createElement("div");
    previewRow.className = "settings-group";
    this.fontSelect = this.select([
      { value: "sans", label: "System sans (clean UI)" },
      { value: "serif", label: "Book serif (Georgia)" },
      { value: "mono", label: "Monospace (code)" },
    ]);
    this.fontSelect.addEventListener("change", () => this.queuePreview());
    this.addRow(previewRow, "Preview font", "Typeface used for rendered Markdown.", this.fontSelect);

    this.previewSizeInput = this.numberInput(12, 28, 1);
    this.previewSizeInput.addEventListener("input", () => this.queuePreview());
    this.addRow(
      previewRow,
      "Preview font size",
      "Base size for body text; headings scale from here.",
      this.sizeControl(this.previewSizeInput, "px"),
    );

    this.lineHeightInput = this.numberInput(1.2, 2.3, 0.05);
    this.lineHeightInput.addEventListener("input", () => this.queuePreview());
    this.addRow(
      previewRow,
      "Line height",
      "Vertical rhythm for paragraphs and lists.",
      this.sizeControl(this.lineHeightInput, "×"),
    );

    this.contentWidthInput = this.numberInput(520, 1400, 20);
    this.contentWidthInput.addEventListener("input", () => this.queuePreview());
    this.addRow(
      previewRow,
      "Content width",
      "Maximum reading width in pixels. 1400 fills the pane.",
      this.sizeControl(this.contentWidthInput, "px"),
    );

    this.loadRemoteInput = document.createElement("input");
    this.loadRemoteInput.type = "checkbox";
    this.loadRemoteInput.addEventListener("change", () => this.queuePreview());
    this.addRow(
      previewRow,
      "Load remote images",
      "When off, remote images show their alt text with a Load button.",
      this.loadRemoteInput,
    );

    this.rawHtmlPolicySelect = this.select([
      { value: "allow", label: "Allow (render raw HTML)" },
      { value: "warn", label: "Warn (render with warnings)" },
      { value: "reject", label: "Reject (error with file and line)" },
    ]);
    this.rawHtmlPolicySelect.addEventListener("change", () => this.queuePreview());
    this.addRow(
      previewRow,
      "Raw HTML policy",
      "Choose whether raw HTML embedded in Markdown is allowed, flagged, or rejected.",
      this.rawHtmlPolicySelect,
    );

    this.previewCssInput = document.createElement("input");
    this.previewCssInput.type = "text";
    this.previewCssInput.className = "settings-input";
    this.previewCssInput.placeholder = "styles/preview.css (or from mdlab.json)";
    this.addRow(
      previewRow,
      "Project preview stylesheet",
      "Relative to project root or absolute path to a CSS file applied to the preview.",
      this.previewCssInput,
    );

    this.printCssInput = document.createElement("input");
    this.printCssInput.type = "text";
    this.printCssInput.className = "settings-input";
    this.printCssInput.placeholder = "styles/print.css (or from mdlab.json)";
    this.addRow(
      previewRow,
      "Project print stylesheet",
      "CSS file applied in Print Preview and when printing / exporting PDF.",
      this.printCssInput,
    );
    preview.appendChild(previewRow);

    // --- MATH ---
    const math = this.makePanel("math", "Math & LaTeX");
    const mathRow = document.createElement("div");
    mathRow.className = "settings-group";
    this.engineSelect = this.select([
      { value: "builtin", label: "Built-in (KaTeX / MathJax, offline)" },
      { value: "native", label: "Native TeX (TeX Live / MiKTeX + dvisvgm)" },
      { value: "auto", label: "Auto (native with built-in fallback)" },
    ]);
    this.engineSelect.addEventListener("change", () => this.queuePreview());
    this.addRow(mathRow, "Render mode", "Native TeX produces SVG; built-in works everywhere.", this.engineSelect);
    this.builtinSelect = this.select([
      { value: "katex", label: "KaTeX (fast default)" },
      { value: "mathjax", label: "MathJax 3 (extended LaTeX)" },
    ]);
    this.builtinSelect.addEventListener("change", () => this.queuePreview());
    this.addRow(mathRow, "Built-in engine", "Used when native TeX is unavailable.", this.builtinSelect);
    math.appendChild(mathRow);

    const detectBlock = document.createElement("section");
    detectBlock.className = "settings-row settings-row-block";
    const detectHead = document.createElement("div");
    detectHead.className = "settings-row-head";
    const detectText = document.createElement("div");
    detectText.className = "settings-row-text";
    const detectTitle = document.createElement("span");
    detectTitle.className = "settings-row-label";
    detectTitle.textContent = "Detected TeX installation";
    const detectDesc = document.createElement("span");
    detectDesc.className = "settings-row-desc";
    detectDesc.textContent = "Scan for xelatex, pdflatex, latex, and dvisvgm.";
    detectText.append(detectTitle, detectDesc);
    const detectActions = document.createElement("div");
    detectActions.className = "settings-inline-actions";
    const rescanBtn = dialogButton("Re-scan");
    rescanBtn.addEventListener("click", async () => {
      rescanBtn.disabled = true;
      rescanBtn.textContent = "Scanning…";
      try {
        this.renderDetection(await this.callbacks.onRescanTex());
      } finally {
        rescanBtn.disabled = false;
        rescanBtn.textContent = "Re-scan";
      }
    });
    const clearCacheBtn = dialogButton("Clear SVG cache");
    clearCacheBtn.addEventListener("click", async () => {
      const removed = await this.callbacks.onClearTexCache();
      this.cacheStatusEl.textContent = `Cleared ${removed} cached TeX SVG entries.`;
    });
    detectActions.append(rescanBtn, clearCacheBtn);
    detectHead.append(detectText, detectActions);
    this.detectionList = document.createElement("div");
    this.detectionList.className = "tex-detect-box";
    this.cacheStatusEl = document.createElement("div");
    this.cacheStatusEl.className = "settings-hint";
    detectBlock.append(detectHead, this.detectionList, this.cacheStatusEl);
    math.appendChild(detectBlock);

    const macroBlock = document.createElement("section");
    macroBlock.className = "settings-row settings-row-block";
    const macroHead = document.createElement("div");
    macroHead.className = "settings-row-text";
    const macroTitle = document.createElement("span");
    macroTitle.className = "settings-row-label";
    macroTitle.textContent = "Macros & preamble";
    this.scopeBadge = document.createElement("span");
    this.scopeBadge.className = "scope-badge";
    macroTitle.appendChild(this.scopeBadge);
    const macroDesc = document.createElement("span");
    macroDesc.className = "settings-row-desc";
    macroDesc.textContent =
      "Macros apply to built-in and native engines. Preamble packages are used by native TeX only.";
    macroHead.append(macroTitle, macroDesc);

    this.macrosArea = document.createElement("textarea");
    this.macrosArea.className = "settings-textarea";
    this.macrosArea.rows = 4;
    this.macrosArea.spellcheck = false;
    this.macrosArea.placeholder =
      "\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand{\\norm}[1]{\\left\\|#1\\right\\|}";
    this.macrosArea.addEventListener("input", () => this.queuePreview());

    this.preambleArea = document.createElement("textarea");
    this.preambleArea.className = "settings-textarea";
    this.preambleArea.rows = 3;
    this.preambleArea.spellcheck = false;
    this.preambleArea.placeholder = "\\usepackage{tikz}\n\\usepackage{mathtools}";
    this.preambleArea.addEventListener("input", () => this.queuePreview());

    macroBlock.append(macroHead, this.macrosArea, this.preambleArea);
    math.appendChild(macroBlock);

    // --- FILES ---
    const files = this.makePanel("files", "Files & storage");
    const filesRow = document.createElement("div");
    filesRow.className = "settings-group";
    this.showStartScreenInput = document.createElement("input");
    this.showStartScreenInput.type = "checkbox";
    this.addRow(
      filesRow,
      "Show on startup",
      "Display the Start screen with recent workspaces and files when no previous session is restored.",
      this.showStartScreenInput,
    );
    this.settingsPathEl = document.createElement("div");
    this.settingsPathEl.className = "settings-path";
    this.addRow(
      filesRow,
      "Settings file",
      "Sessions, recent projects, macros, and appearance are stored here as JSON.",
      this.settingsPathEl,
    );
    this.openFolderButton = dialogButton("Open settings folder");
    this.openFolderButton.addEventListener("click", () => this.callbacks.onOpenSettingsFolder());
    this.addRow(
      filesRow,
      "Storage location",
      "Open the folder that contains settings.json.",
      this.openFolderButton,
    );
    const defaultAppsButton = dialogButton("Default apps…");
    defaultAppsButton.addEventListener("click", () => this.callbacks.onOpenDefaultApps());
    this.addRow(
      filesRow,
      "File associations (.md, .markdown, .mdx)",
      "Set MarkdownLab as the default Markdown viewer in OS Default Apps settings.",
      defaultAppsButton,
    );
    files.appendChild(filesRow);

    // --- EXPORT ---
    const exportPanel = this.makePanel("export", "Export");
    const exportRow = document.createElement("div");
    exportRow.className = "settings-row settings-row-block";
    const exportText = document.createElement("div");
    exportText.className = "settings-row-text";
    const exportTitle = document.createElement("span");
    exportTitle.className = "settings-row-label";
    exportTitle.textContent = "Export Studio";
    const exportDesc = document.createElement("span");
    exportDesc.className = "settings-row-desc";
    exportDesc.textContent =
      "Export standalone HTML, PDF, DOCX (with Pandoc), or stripped Markdown. Batch, merge, and split tools live in the Export Studio.";
    exportText.append(exportTitle, exportDesc);
    this.openExportButton = dialogButton("Open Export Studio");
    this.openExportButton.addEventListener("click", () => {
      this.shell.close();
      this.callbacks.onOpenExport();
    });
    exportRow.append(exportText, this.openExportButton);
    exportPanel.appendChild(exportRow);

    // --- SHORTCUTS ---
    const shortcuts = this.makePanel("shortcuts", "Keyboard shortcuts");
    const shortcutGrid = document.createElement("div");
    shortcutGrid.className = "shortcuts-grid";
    for (const shortcut of SHORTCUTS) {
      const row = document.createElement("div");
      row.className = "shortcut-row";
      const keys = document.createElement("kbd");
      keys.textContent = shortcut.keys;
      const action = document.createElement("span");
      action.textContent = shortcut.action;
      row.append(keys, action);
      shortcutGrid.appendChild(row);
    }
    shortcuts.appendChild(shortcutGrid);

    this.content.append(
      ...this.panels.values(),
    );
    layout.append(nav, this.content);

    for (const button of this.panels.values()) {
      for (const input of Array.from(button.querySelectorAll("input, select, textarea"))) {
        input.addEventListener("change", () => this.queuePreview());
      }
    }

    this.resetButton = dialogButton("Reset section");
    this.resetButton.addEventListener("click", () => this.resetActiveSection());

    const cancel = dialogButton("Cancel");
    cancel.addEventListener("click", () => this.shell.close());
    const apply = dialogButton("Apply", "primary");
    apply.addEventListener("click", () => this.handleApply());

    const spacer = document.createElement("span");
    spacer.className = "settings-footer-spacer";
    this.shell.footer.append(this.resetButton, spacer, cancel, apply);
    this.shell.body.append(searchWrap, layout);
  }

  open(params: {
    settings: AppSettings;
    projectRoot: string | null;
    projectName: string | null;
    detection: TexDetectionResult | null;
    settingsPath: string;
    initialSection?: SettingsSection;
  }): void {
    this.applied = false;
    this.suppressPreview = true;
    this.currentOverridesMap = { ...params.settings.themeOverrides };

    this.themeSelect.value = params.settings.theme;
    this.presetSelect.value = params.settings.layoutPreset;
    this.fontSelect.value = params.settings.fontFamily;
    this.editorSizeInput.value = String(params.settings.editorFontSize);
    this.previewSizeInput.value = String(params.settings.previewFontSize);
    this.lineHeightInput.value = String(params.settings.lineHeight);
    this.contentWidthInput.value = String(params.settings.contentWidth);
    this.autosaveInput.checked = params.settings.autosave;
    this.showStartScreenInput.checked = params.settings.showStartScreen !== false;
    const lint = params.settings.lintRules;
    this.lintH1Input.checked = lint?.h1InBody !== false;
    this.lintSkippedHeadingInput.checked = lint?.skippedHeadingLevels !== false;
    this.lintMissingDescInput.checked = lint?.missingDescription !== false;
    this.lintOrphanSolutionInput.checked = lint?.orphanSolution !== false;
    this.loadRemoteInput.checked = params.settings.loadRemoteImages !== false;
    this.rawHtmlPolicySelect.value = params.settings.rawHtmlPolicy ?? "allow";
    this.populateThemeColorPickers();

    this.engineSelect.value = params.settings.mathEngine;
    this.builtinSelect.value = params.settings.builtinMathEngine;

    if (params.projectRoot) {
      this.activeScope = "project";
      this.scopeBadge.textContent = `Project: ${params.projectName ?? params.projectRoot}`;
      const projectConfig = params.settings.projectMathConfigs[params.projectRoot];
      this.macrosArea.value = projectConfig?.macros ?? params.settings.globalMacros;
      this.preambleArea.value = projectConfig?.preamble ?? params.settings.globalPreamble;
      const styleCfg = params.settings.projectStyleConfigs?.[params.projectRoot];
      this.previewCssInput.value =
        styleCfg?.previewStylesheet ?? params.settings.globalPreviewStylesheet ?? "";
      this.printCssInput.value =
        styleCfg?.printStylesheet ?? params.settings.globalPrintStylesheet ?? "";
    } else {
      this.activeScope = "global";
      this.scopeBadge.textContent = "Global defaults";
      this.macrosArea.value = params.settings.globalMacros;
      this.preambleArea.value = params.settings.globalPreamble;
      this.previewCssInput.value = params.settings.globalPreviewStylesheet ?? "";
      this.printCssInput.value = params.settings.globalPrintStylesheet ?? "";
    }

    this.cacheStatusEl.textContent = "";
    this.settingsPathEl.textContent = params.settingsPath;
    this.renderDetection(params.detection);
    this.searchInput.value = "";
    this.showSection(params.initialSection ?? "appearance");

    this.shell.setTitle("Settings");
    this.shell.open();
    this.suppressPreview = false;
  }

  isOpen(): boolean {
    return this.shell.isOpen();
  }

  close(): void {
    this.shell.close();
  }

  private makePanel(id: SettingsSection, title: string): HTMLElement {
    const panel = document.createElement("section");
    panel.className = "settings-panel hidden";
    panel.dataset.section = id;

    const heading = document.createElement("h3");
    heading.className = "settings-panel-title";
    heading.textContent = title;
    panel.appendChild(heading);

    this.panels.set(id, panel);
    return panel;
  }

  private select(options: Array<{ value: string; label: string }>): HTMLSelectElement {
    const select = document.createElement("select");
    select.className = "settings-input";
    for (const option of options) {
      const el = document.createElement("option");
      el.value = option.value;
      el.textContent = option.label;
      select.appendChild(el);
    }
    return select;
  }

  private numberInput(min: number, max: number, step: number): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "number";
    input.className = "settings-input settings-number";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    return input;
  }

  private sizeControl(input: HTMLInputElement, suffix: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "settings-size-control";
    const label = document.createElement("span");
    label.textContent = suffix;
    wrap.append(input, label);
    return wrap;
  }

  private addRow(
    parent: HTMLElement,
    label: string,
    description: string,
    control: HTMLElement,
  ): void {
    const row = document.createElement("div");
    row.className = "settings-row";
    row.dataset.search = `${label} ${description}`.toLowerCase();

    const text = document.createElement("div");
    text.className = "settings-row-text";
    const title = document.createElement("span");
    title.className = "settings-row-label";
    title.textContent = label;
    const desc = document.createElement("span");
    desc.className = "settings-row-desc";
    desc.textContent = description;
    text.append(title, desc);

    const controlWrap = document.createElement("div");
    controlWrap.className = "settings-row-control";
    controlWrap.appendChild(control);

    row.append(text, controlWrap);
    parent.appendChild(row);
  }

  private showSection(section: SettingsSection): void {
    this.activeSection = section;
    for (const [id, button] of this.nav) {
      button.classList.toggle("active", id === section);
    }
    for (const [id, panel] of this.panels) {
      panel.classList.toggle("hidden", id !== section);
    }
    this.searchInput.value = "";
    this.applyFilter("");
  }

  private applyFilter(query: string): void {
    const q = query.trim().toLowerCase();
    if (!q) {
      for (const [id, panel] of this.panels) {
        panel.classList.toggle("hidden", id !== this.activeSection);
        for (const row of Array.from(panel.querySelectorAll<HTMLElement>(".settings-row"))) {
          row.classList.remove("hidden");
        }
      }
      for (const button of this.nav.values()) {
        button.classList.remove("dimmed");
      }
      return;
    }

    for (const [id, panel] of this.panels) {
      let hasMatch = false;
      for (const row of Array.from(panel.querySelectorAll<HTMLElement>(".settings-row"))) {
        const haystack = `${row.dataset.search ?? ""} ${row.textContent ?? ""}`.toLowerCase();
        const match = haystack.includes(q);
        row.classList.toggle("hidden", !match);
        hasMatch = hasMatch || match;
      }
      panel.classList.toggle("hidden", !hasMatch);
      this.nav.get(id)?.classList.toggle("dimmed", !hasMatch);
    }
  }

  private queuePreview(): void {
    if (this.suppressPreview) {
      return;
    }
    this.callbacks.onPreviewSettings(this.previewPatch());
  }

  private previewPatch(): SettingsPreviewPatch {
    const clamp = (value: number, min: number, max: number, fallback: number): number =>
      Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    return {
      theme: this.themeSelect.value as ThemeId,
      fontFamily: this.fontSelect.value as FontFamilyChoice,
      editorFontSize: Math.round(clamp(Number(this.editorSizeInput.value), 11, 24, 14)),
      previewFontSize: Math.round(clamp(Number(this.previewSizeInput.value), 12, 28, 16)),
      lineHeight: Number(clamp(Number(this.lineHeightInput.value), 1.2, 2.3, 1.7).toFixed(2)),
      contentWidth: Math.round(clamp(Number(this.contentWidthInput.value), 520, 1400, 780)),
      loadRemoteImages: this.loadRemoteInput.checked,
      rawHtmlPolicy: this.rawHtmlPolicySelect.value as RawHtmlPolicy,
    };
  }

  private resetActiveSection(): void {
    if (this.activeSection === "appearance") {
      this.themeSelect.value = "system";
      this.presetSelect.value = "developer";
      delete this.currentOverridesMap[resolveThemeId("system")];
      this.populateThemeColorPickers();
    } else if (this.activeSection === "editor") {
      this.autosaveInput.checked = false;
      this.editorSizeInput.value = "14";
      this.lintH1Input.checked = true;
      this.lintSkippedHeadingInput.checked = true;
      this.lintMissingDescInput.checked = true;
      this.lintOrphanSolutionInput.checked = true;
    } else if (this.activeSection === "preview") {
      this.fontSelect.value = "sans";
      this.previewSizeInput.value = "16";
      this.lineHeightInput.value = "1.7";
      this.contentWidthInput.value = "780";
      this.loadRemoteInput.checked = true;
      this.rawHtmlPolicySelect.value = "allow";
      this.previewCssInput.value = "";
      this.printCssInput.value = "";
    } else if (this.activeSection === "math") {
      this.engineSelect.value = "builtin";
      this.builtinSelect.value = "katex";
      this.macrosArea.value = "";
      this.preambleArea.value = "";
    } else if (this.activeSection === "files") {
      this.showStartScreenInput.checked = true;
    }
    this.queuePreview();
  }

  private populateThemeColorPickers(): void {
    const resolved = resolveThemeId(this.themeSelect.value as ThemeId);
    const saved = this.currentOverridesMap[resolved] ?? {};
    const computed = getComputedStyle(document.documentElement);

    const defaults: Record<keyof ThemeColorOverrides, string> = {
      heading1: normalizeHex(computed.getPropertyValue("--heading-1"), "#2563eb"),
      heading2: normalizeHex(computed.getPropertyValue("--heading-2"), "#0369a1"),
      heading3: normalizeHex(computed.getPropertyValue("--heading-3"), "#0f766e"),
      heading4: normalizeHex(computed.getPropertyValue("--heading-4"), "#4338ca"),
      heading5: normalizeHex(computed.getPropertyValue("--heading-5"), "#6d28d9"),
      heading6: normalizeHex(computed.getPropertyValue("--heading-6"), "#475569"),
      codeBlockBg: normalizeHex(computed.getPropertyValue("--code-block-bg"), "#f1f5f9"),
      calloutNote: normalizeHex(computed.getPropertyValue("--callout-note-color"), "#2563eb"),
      calloutWarning: normalizeHex(computed.getPropertyValue("--callout-warning-color"), "#d97706"),
    };

    for (const key of Object.keys(this.colorInputs) as Array<keyof ThemeColorOverrides>) {
      this.colorInputs[key].value = saved[key] ?? defaults[key];
      this.colorInputs[key].dataset.dirty = saved[key] ? "true" : "false";
    }
  }

  private resetCurrentThemeColors(): void {
    const resolved = resolveThemeId(this.themeSelect.value as ThemeId);
    delete this.currentOverridesMap[resolved];
    for (const key of Object.keys(this.colorInputs) as Array<keyof ThemeColorOverrides>) {
      this.colorInputs[key].dataset.dirty = "false";
    }
    this.populateThemeColorPickers();
  }

  private handleApply(): void {
    const resolvedThemeKey = resolveThemeId(this.themeSelect.value as ThemeId);
    const themeOverrides: ThemeColorOverrides = {};
    for (const key of Object.keys(this.colorInputs) as Array<keyof ThemeColorOverrides>) {
      if (this.colorInputs[key].dataset.dirty === "true") {
        themeOverrides[key] = this.colorInputs[key].value;
      }
    }

    const preview = this.previewPatch();
    this.applied = true;
    this.callbacks.onApplySettings({
      mathEngine: this.engineSelect.value as MathEngineMode,
      builtinMathEngine: this.builtinSelect.value as BuiltinMathEngine,
      macros: this.macrosArea.value,
      preamble: this.preambleArea.value,
      scope: this.activeScope,
      theme: preview.theme,
      layoutPreset: this.presetSelect.value as LayoutPreset,
      fontFamily: preview.fontFamily,
      editorFontSize: preview.editorFontSize,
      previewFontSize: preview.previewFontSize,
      lineHeight: preview.lineHeight,
      contentWidth: preview.contentWidth,
      autosave: this.autosaveInput.checked,
      showStartScreen: this.showStartScreenInput.checked,
      loadRemoteImages: preview.loadRemoteImages,
      rawHtmlPolicy: preview.rawHtmlPolicy,
      lintRules: {
        h1InBody: this.lintH1Input.checked,
        skippedHeadingLevels: this.lintSkippedHeadingInput.checked,
        missingDescription: this.lintMissingDescInput.checked,
        orphanSolution: this.lintOrphanSolutionInput.checked,
      },
      previewStylesheet: this.previewCssInput.value.trim(),
      printStylesheet: this.printCssInput.value.trim(),
      resolvedThemeKey,
      themeOverrides,
    });
    this.shell.close();
  }

  private renderDetection(detection: TexDetectionResult | null): void {
    this.detectionList.replaceChildren();
    if (!detection) {
      this.detectionList.textContent = "Detection pending…";
      return;
    }

    const summary = document.createElement("div");
    summary.className = detection.available ? "tex-status-ok" : "tex-status-none";
    summary.textContent = detection.available
      ? `${detection.distribution} detected (preferred: ${detection.preferredEngine ?? "none"} + dvisvgm)`
      : "No native TeX engine + dvisvgm found on PATH or standard install folders. Built-in KaTeX/MathJax works offline.";
    this.detectionList.appendChild(summary);

    const grid = document.createElement("div");
    grid.className = "tex-bin-grid";
    const bins = [
      ["xelatex", detection.xelatex],
      ["latex", detection.latex],
      ["pdflatex", detection.pdflatex],
      ["dvisvgm", detection.dvisvgm],
    ] as const;

    for (const [label, info] of bins) {
      const nameEl = document.createElement("span");
      nameEl.className = "tex-bin-name";
      nameEl.textContent = label;
      const pathEl = document.createElement("span");
      pathEl.className = info ? "tex-bin-path" : "tex-bin-missing";
      pathEl.textContent = info ? info.path : "Not found";
      if (info?.version) {
        pathEl.title = info.version;
      }
      grid.append(nameEl, pathEl);
    }
    this.detectionList.appendChild(grid);
  }
}

function normalizeHex(raw: string, fallback: string): string {
  const value = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value)) {
    return value.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`.toLowerCase();
  }
  return fallback;
}
