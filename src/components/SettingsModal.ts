import { invoke } from "@tauri-apps/api/core";
import type {
  AppInfo,
  AppSettings,
  BuiltinMathEngine,
  FontFamilyChoice,
  LayoutPreset,
  MathEngineMode,
  TexDetectionResult,
  ThemeColorOverrides,
  ThemeId,
} from "../types";
import { THEME_OPTIONS, resolveThemeId } from "../themes/themeManager";

export interface SettingsModalCallbacks {
  onApplySettings: (patch: {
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
    resolvedThemeKey: string;
    themeOverrides: ThemeColorOverrides;
  }) => void;
  onRescanTex: () => Promise<TexDetectionResult>;
  onClearTexCache: () => Promise<number>;
}

/**
 * Tabbed Settings modal for Appearance (themes, typography, per-theme H1-H6/callout/code colors)
 * and Math/LaTeX engine configuration.
 */
export class SettingsModal {
  private readonly backdrop: HTMLElement;
  private readonly appearanceTabBtn: HTMLButtonElement;
  private readonly mathTabBtn: HTMLButtonElement;
  private readonly aboutTabBtn: HTMLButtonElement;
  private readonly appearancePanel: HTMLElement;
  private readonly mathPanel: HTMLElement;
  private readonly aboutPanel: HTMLElement;

  // Appearance inputs
  private readonly themeSelect: HTMLSelectElement;
  private readonly presetSelect: HTMLSelectElement;
  private readonly fontSelect: HTMLSelectElement;
  private readonly editorSizeInput: HTMLInputElement;
  private readonly previewSizeInput: HTMLInputElement;
  private readonly lineHeightInput: HTMLInputElement;
  private readonly contentWidthInput: HTMLInputElement;
  private readonly colorInputs: Record<keyof ThemeColorOverrides, HTMLInputElement>;

  // Math inputs
  private readonly engineSelect: HTMLSelectElement;
  private readonly builtinSelect: HTMLSelectElement;
  private readonly scopeBadge: HTMLElement;
  private readonly macrosArea: HTMLTextAreaElement;
  private readonly preambleArea: HTMLTextAreaElement;
  private readonly detectionList: HTMLElement;
  private readonly settingsPathEl: HTMLElement;
  private readonly cacheStatusEl: HTMLElement;
  private readonly callbacks: SettingsModalCallbacks;

  private activeScope: "project" | "global" = "global";
  private currentOverridesMap: Record<string, ThemeColorOverrides> = {};

  constructor(callbacks: SettingsModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement("div");
    this.backdrop.className = "modal-backdrop hidden";
    this.backdrop.setAttribute("role", "dialog");
    this.backdrop.setAttribute("aria-modal", "true");
    this.backdrop.setAttribute("aria-label", "MarkdownLab Settings");

    const dialog = document.createElement("div");
    dialog.className = "settings-modal";

    const header = document.createElement("div");
    header.className = "settings-header";
    const h2 = document.createElement("h2");
    h2.textContent = "MarkdownLab Settings";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-btn";
    closeBtn.textContent = "×";
    closeBtn.title = "Close Settings (Esc)";
    closeBtn.addEventListener("click", () => this.close());
    header.appendChild(h2);
    header.appendChild(closeBtn);

    const tabsRow = document.createElement("div");
    tabsRow.className = "settings-tabs";
    this.appearanceTabBtn = document.createElement("button");
    this.appearanceTabBtn.type = "button";
    this.appearanceTabBtn.className = "settings-tab active";
    this.appearanceTabBtn.textContent = "Themes & Layout";
    this.mathTabBtn = document.createElement("button");
    this.mathTabBtn.type = "button";
    this.mathTabBtn.className = "settings-tab";
    this.mathTabBtn.textContent = "Math & LaTeX";
    this.aboutTabBtn = document.createElement("button");
    this.aboutTabBtn.type = "button";
    this.aboutTabBtn.className = "settings-tab";
    this.aboutTabBtn.textContent = "About & Credits";
    this.appearanceTabBtn.addEventListener("click", () => this.switchTab("appearance"));
    this.mathTabBtn.addEventListener("click", () => this.switchTab("math"));
    this.aboutTabBtn.addEventListener("click", () => this.switchTab("about"));
    tabsRow.appendChild(this.appearanceTabBtn);
    tabsRow.appendChild(this.mathTabBtn);
    tabsRow.appendChild(this.aboutTabBtn);

    const body = document.createElement("div");
    body.className = "settings-body";

    // --- APPEARANCE PANEL ---
    this.appearancePanel = document.createElement("div");
    this.appearancePanel.className = "settings-panel";

    const themeSec = document.createElement("section");
    themeSec.className = "settings-section";
    themeSec.innerHTML = "<h3>Theme & Layout Preset</h3>";

    const themeRow = document.createElement("div");
    themeRow.className = "settings-grid-2";

    const themeField = document.createElement("label");
    themeField.className = "settings-field";
    themeField.innerHTML = "<span>Color theme</span>";
    this.themeSelect = document.createElement("select");
    this.themeSelect.className = "settings-input";
    for (const opt of THEME_OPTIONS) {
      const el = document.createElement("option");
      el.value = opt.id;
      el.textContent = opt.label;
      this.themeSelect.appendChild(el);
    }
    this.themeSelect.addEventListener("change", () => this.populateThemeColorPickers());
    themeField.appendChild(this.themeSelect);

    const presetField = document.createElement("label");
    presetField.className = "settings-field";
    presetField.innerHTML = "<span>Layout preset</span>";
    this.presetSelect = document.createElement("select");
    this.presetSelect.className = "settings-input";
    this.presetSelect.innerHTML = `
      <option value="developer">Developer (Split + Tree + Outline)</option>
      <option value="writer">Writer (Centred, distraction-free)</option>
      <option value="reader">Reader (Preview, wide margins, large type)</option>
      <option value="dashboard">Dashboard (Project cards grid)</option>
    `;
    presetField.appendChild(this.presetSelect);

    themeRow.appendChild(themeField);
    themeRow.appendChild(presetField);
    themeSec.appendChild(themeRow);

    // Typography Section
    const typoSec = document.createElement("section");
    typoSec.className = "settings-section";
    typoSec.innerHTML = "<h3>Typography & Content Width</h3>";

    const typoGrid = document.createElement("div");
    typoGrid.className = "settings-grid-2";

    const fontField = document.createElement("label");
    fontField.className = "settings-field";
    fontField.innerHTML = "<span>Preview font family</span>";
    this.fontSelect = document.createElement("select");
    this.fontSelect.className = "settings-input";
    this.fontSelect.innerHTML = `
      <option value="sans">System Sans (UI / Clean)</option>
      <option value="serif">Book Serif (Georgia)</option>
      <option value="mono">Monospace (Code)</option>
    `;
    fontField.appendChild(this.fontSelect);

    const widthField = document.createElement("label");
    widthField.className = "settings-field";
    widthField.innerHTML = "<span>Preview width (px, 1400 = Full)</span>";
    this.contentWidthInput = document.createElement("input");
    this.contentWidthInput.type = "number";
    this.contentWidthInput.min = "520";
    this.contentWidthInput.max = "1400";
    this.contentWidthInput.step = "20";
    this.contentWidthInput.className = "settings-input";
    widthField.appendChild(this.contentWidthInput);

    const edSizeField = document.createElement("label");
    edSizeField.className = "settings-field";
    edSizeField.innerHTML = "<span>Editor font size (px)</span>";
    this.editorSizeInput = document.createElement("input");
    this.editorSizeInput.type = "number";
    this.editorSizeInput.min = "11";
    this.editorSizeInput.max = "24";
    this.editorSizeInput.className = "settings-input";
    edSizeField.appendChild(this.editorSizeInput);

    const pvSizeField = document.createElement("label");
    pvSizeField.className = "settings-field";
    pvSizeField.innerHTML = "<span>Preview font size (px)</span>";
    this.previewSizeInput = document.createElement("input");
    this.previewSizeInput.type = "number";
    this.previewSizeInput.min = "12";
    this.previewSizeInput.max = "28";
    this.previewSizeInput.className = "settings-input";
    pvSizeField.appendChild(this.previewSizeInput);

    const lhField = document.createElement("label");
    lhField.className = "settings-field";
    lhField.innerHTML = "<span>Preview line height</span>";
    this.lineHeightInput = document.createElement("input");
    this.lineHeightInput.type = "number";
    this.lineHeightInput.min = "1.2";
    this.lineHeightInput.max = "2.3";
    this.lineHeightInput.step = "0.05";
    this.lineHeightInput.className = "settings-input";
    lhField.appendChild(this.lineHeightInput);

    typoGrid.appendChild(fontField);
    typoGrid.appendChild(widthField);
    typoGrid.appendChild(edSizeField);
    typoGrid.appendChild(pvSizeField);
    typoGrid.appendChild(lhField);
    typoSec.appendChild(typoGrid);

    // Per-theme heading/callout/code overrides
    const colorSec = document.createElement("section");
    colorSec.className = "settings-section";
    const colorHead = document.createElement("div");
    colorHead.className = "settings-section-head";
    const colorTitle = document.createElement("h3");
    colorTitle.textContent = "Per-Theme Headings, Callouts & Code Tint";
    const resetColorsBtn = document.createElement("button");
    resetColorsBtn.type = "button";
    resetColorsBtn.className = "tb-btn";
    resetColorsBtn.textContent = "Reset Theme Colors";
    resetColorsBtn.addEventListener("click", () => this.resetCurrentThemeColors());
    colorHead.appendChild(colorTitle);
    colorHead.appendChild(resetColorsBtn);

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
      wrap.appendChild(input);
      wrap.appendChild(span);
      colorGrid.appendChild(wrap);
      return input;
    };

    this.colorInputs = {
      heading1: makeColorField("heading1", "H1"),
      heading2: makeColorField("heading2", "H2"),
      heading3: makeColorField("heading3", "H3"),
      heading4: makeColorField("heading4", "H4"),
      heading5: makeColorField("heading5", "H5"),
      heading6: makeColorField("heading6", "H6"),
      codeBlockBg: makeColorField("codeBlockBg", "Code Block"),
      calloutNote: makeColorField("calloutNote", "Note Callout"),
      calloutWarning: makeColorField("calloutWarning", "Warn Callout"),
    };

    colorSec.appendChild(colorHead);
    colorSec.appendChild(colorGrid);

    this.appearancePanel.appendChild(themeSec);
    this.appearancePanel.appendChild(typoSec);
    this.appearancePanel.appendChild(colorSec);

    // --- MATH PANEL ---
    this.mathPanel = document.createElement("div");
    this.mathPanel.className = "settings-panel hidden";

    const engineSec = document.createElement("section");
    engineSec.className = "settings-section";
    engineSec.innerHTML = "<h3>Math Render Engine</h3>";

    const row1 = document.createElement("label");
    row1.className = "settings-field";
    row1.innerHTML = "<span>Render mode</span>";
    this.engineSelect = document.createElement("select");
    this.engineSelect.className = "settings-input";
    this.engineSelect.innerHTML = `
      <option value="builtin">Built-in (KaTeX / MathJax — works everywhere offline)</option>
      <option value="native">Native TeX (Auto-detected TeX Live / MiKTeX SVG)</option>
      <option value="auto">Auto (Native TeX with Built-in fallback per expression)</option>
    `;
    row1.appendChild(this.engineSelect);

    const row2 = document.createElement("label");
    row2.className = "settings-field";
    row2.innerHTML = "<span>Built-in engine</span>";
    this.builtinSelect = document.createElement("select");
    this.builtinSelect.className = "settings-input";
    this.builtinSelect.innerHTML = `
      <option value="katex">KaTeX (fast default)</option>
      <option value="mathjax">MathJax 3 (extended LaTeX support)</option>
    `;
    row2.appendChild(this.builtinSelect);

    engineSec.appendChild(row1);
    engineSec.appendChild(row2);

    const detectSec = document.createElement("section");
    detectSec.className = "settings-section";

    const detectHead = document.createElement("div");
    detectHead.className = "settings-section-head";
    const detectTitle = document.createElement("h3");
    detectTitle.textContent = "Detected Local TeX Installation";

    const detectActions = document.createElement("div");
    detectActions.className = "settings-inline-actions";

    const rescanBtn = document.createElement("button");
    rescanBtn.type = "button";
    rescanBtn.className = "tb-btn";
    rescanBtn.textContent = "Re-scan TeX";
    rescanBtn.addEventListener("click", async () => {
      rescanBtn.disabled = true;
      rescanBtn.textContent = "Scanning…";
      try {
        const res = await this.callbacks.onRescanTex();
        this.renderDetection(res);
      } finally {
        rescanBtn.disabled = false;
        rescanBtn.textContent = "Re-scan TeX";
      }
    });

    const clearCacheBtn = document.createElement("button");
    clearCacheBtn.type = "button";
    clearCacheBtn.className = "tb-btn";
    clearCacheBtn.textContent = "Clear SVG Cache";
    clearCacheBtn.addEventListener("click", async () => {
      const removed = await this.callbacks.onClearTexCache();
      this.cacheStatusEl.textContent = `Cleared TeX SVG cache (${removed} in-memory entries).`;
    });

    detectActions.appendChild(rescanBtn);
    detectActions.appendChild(clearCacheBtn);
    detectHead.appendChild(detectTitle);
    detectHead.appendChild(detectActions);

    this.detectionList = document.createElement("div");
    this.detectionList.className = "tex-detect-box";
    this.cacheStatusEl = document.createElement("div");
    this.cacheStatusEl.className = "settings-hint";

    detectSec.appendChild(detectHead);
    detectSec.appendChild(this.detectionList);
    detectSec.appendChild(this.cacheStatusEl);

    const macroSec = document.createElement("section");
    macroSec.className = "settings-section";
    const macroHead = document.createElement("div");
    macroHead.className = "settings-section-head";
    const macroTitle = document.createElement("h3");
    macroTitle.textContent = "LaTeX Macros & Preamble Snippets";
    this.scopeBadge = document.createElement("span");
    this.scopeBadge.className = "scope-badge";
    macroHead.appendChild(macroTitle);
    macroHead.appendChild(this.scopeBadge);

    const macroLabel = document.createElement("label");
    macroLabel.className = "settings-field";
    macroLabel.innerHTML = "<span>Custom macros (e.g. <code>\\newcommand{\\R}{\\mathbb{R}}</code>)</span>";
    this.macrosArea = document.createElement("textarea");
    this.macrosArea.className = "settings-textarea";
    this.macrosArea.rows = 3;
    this.macrosArea.placeholder = "\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand{\\norm}[1]{\\left\\|#1\\right\\|}";
    macroLabel.appendChild(this.macrosArea);

    const preambleLabel = document.createElement("label");
    preambleLabel.className = "settings-field";
    preambleLabel.innerHTML = "<span>Native TeX preamble packages (e.g. <code>\\usepackage{tikz}</code>)</span>";
    this.preambleArea = document.createElement("textarea");
    this.preambleArea.className = "settings-textarea";
    this.preambleArea.rows = 3;
    this.preambleArea.placeholder = "\\usepackage{tikz}\n\\usepackage{mathtools}";
    preambleLabel.appendChild(this.preambleArea);

    macroSec.appendChild(macroHead);
    macroSec.appendChild(macroLabel);
    macroSec.appendChild(preambleLabel);

    this.mathPanel.appendChild(engineSec);
    this.mathPanel.appendChild(detectSec);
    this.mathPanel.appendChild(macroSec);

    this.settingsPathEl = document.createElement("div");
    this.settingsPathEl.className = "settings-path";

    this.aboutPanel = document.createElement("div");
    this.aboutPanel.className = "settings-panel hidden";
    this.aboutPanel.innerHTML = '<div class="tex-detect-box">Loading app info…</div>';

    body.appendChild(this.appearancePanel);
    body.appendChild(this.mathPanel);
    body.appendChild(this.aboutPanel);
    body.appendChild(this.settingsPathEl);

    const footer = document.createElement("div");
    footer.className = "settings-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "tb-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "tb-btn primary-btn";
    saveBtn.textContent = "Save & Apply";
    saveBtn.addEventListener("click", () => this.handleSave());

    footer.appendChild(cancelBtn);
    footer.appendChild(saveBtn);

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

  private switchTab(tab: "appearance" | "math" | "about"): void {
    this.appearanceTabBtn.classList.toggle("active", tab === "appearance");
    this.mathTabBtn.classList.toggle("active", tab === "math");
    this.aboutTabBtn.classList.toggle("active", tab === "about");
    this.appearancePanel.classList.toggle("hidden", tab !== "appearance");
    this.mathPanel.classList.toggle("hidden", tab !== "math");
    this.aboutPanel.classList.toggle("hidden", tab !== "about");
    if (tab === "about") {
      void this.loadAboutInfo();
    }
  }

  private async loadAboutInfo(): Promise<void> {
    try {
      const info = await invoke<AppInfo>("get_app_info");
      this.aboutPanel.innerHTML = "";

      const card = document.createElement("div");
      card.className = "tex-detect-box";
      const title = document.createElement("div");
      title.className = "about-app-title";
      title.textContent = `${info.name} v${info.version}`;
      const desc = document.createElement("div");
      desc.textContent = info.description;
      const meta = document.createElement("div");
      meta.className = "settings-hint";
      meta.textContent = `Author: ${info.authors} · License: ${info.license}`;
      card.appendChild(title);
      card.appendChild(desc);
      card.appendChild(meta);

      const notesSec = document.createElement("section");
      notesSec.className = "settings-section";
      const notesH = document.createElement("h3");
      notesH.textContent = "Release Notes";
      const notesPre = document.createElement("pre");
      notesPre.className = "about-markdown-pre";
      notesPre.textContent = info.releaseNotes;
      notesSec.appendChild(notesH);
      notesSec.appendChild(notesPre);

      const creditsSec = document.createElement("section");
      creditsSec.className = "settings-section";
      const creditsH = document.createElement("h3");
      creditsH.textContent = "Credits & Open-Source Attributions";
      const creditsPre = document.createElement("pre");
      creditsPre.className = "about-markdown-pre";
      creditsPre.textContent = info.credits;
      creditsSec.appendChild(creditsH);
      creditsSec.appendChild(creditsPre);

      this.aboutPanel.appendChild(card);
      this.aboutPanel.appendChild(notesSec);
      this.aboutPanel.appendChild(creditsSec);
    } catch (err) {
      this.aboutPanel.textContent = `Failed to load app info: ${String(err)}`;
    }
  }

  open(params: {
    settings: AppSettings;
    projectRoot: string | null;
    projectName: string | null;
    detection: TexDetectionResult | null;
    settingsPath: string;
    initialTab?: "appearance" | "math" | "about";
  }): void {
    this.currentOverridesMap = { ...params.settings.themeOverrides };

    this.themeSelect.value = params.settings.theme;
    this.presetSelect.value = params.settings.layoutPreset;
    this.fontSelect.value = params.settings.fontFamily;
    this.editorSizeInput.value = String(params.settings.editorFontSize);
    this.previewSizeInput.value = String(params.settings.previewFontSize);
    this.lineHeightInput.value = String(params.settings.lineHeight);
    this.contentWidthInput.value = String(params.settings.contentWidth);
    this.populateThemeColorPickers();

    this.engineSelect.value = params.settings.mathEngine;
    this.builtinSelect.value = params.settings.builtinMathEngine;

    if (params.projectRoot) {
      this.activeScope = "project";
      this.scopeBadge.textContent = `Project: ${params.projectName ?? params.projectRoot}`;
      const projCfg = params.settings.projectMathConfigs[params.projectRoot];
      this.macrosArea.value = projCfg?.macros ?? params.settings.globalMacros;
      this.preambleArea.value = projCfg?.preamble ?? params.settings.globalPreamble;
    } else {
      this.activeScope = "global";
      this.scopeBadge.textContent = "Global Defaults";
      this.macrosArea.value = params.settings.globalMacros;
      this.preambleArea.value = params.settings.globalPreamble;
    }

    this.cacheStatusEl.textContent = "";
    this.settingsPathEl.textContent = `Config file: ${params.settingsPath}`;
    this.renderDetection(params.detection);
    this.switchTab(params.initialTab ?? "appearance");
    this.backdrop.classList.remove("hidden");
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
      this.colorInputs[key].onchange = () => {
        this.colorInputs[key].dataset.dirty = "true";
      };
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

  private handleSave(): void {
    const resolvedThemeKey = resolveThemeId(this.themeSelect.value as ThemeId);
    const themeOverrides: ThemeColorOverrides = {};
    for (const key of Object.keys(this.colorInputs) as Array<keyof ThemeColorOverrides>) {
      if (this.colorInputs[key].dataset.dirty === "true") {
        themeOverrides[key] = this.colorInputs[key].value;
      }
    }

    const clamp = (val: number, min: number, max: number, fallback: number): number =>
      Number.isFinite(val) ? Math.min(max, Math.max(min, val)) : fallback;

    this.callbacks.onApplySettings({
      mathEngine: this.engineSelect.value as MathEngineMode,
      builtinMathEngine: this.builtinSelect.value as BuiltinMathEngine,
      macros: this.macrosArea.value,
      preamble: this.preambleArea.value,
      scope: this.activeScope,
      theme: this.themeSelect.value as ThemeId,
      layoutPreset: this.presetSelect.value as LayoutPreset,
      fontFamily: this.fontSelect.value as FontFamilyChoice,
      editorFontSize: Math.round(clamp(Number(this.editorSizeInput.value), 11, 24, 14)),
      previewFontSize: Math.round(clamp(Number(this.previewSizeInput.value), 12, 28, 16)),
      lineHeight: Number(clamp(Number(this.lineHeightInput.value), 1.2, 2.3, 1.7).toFixed(2)),
      contentWidth: Math.round(clamp(Number(this.contentWidthInput.value), 520, 1400, 780)),
      resolvedThemeKey,
      themeOverrides,
    });
    this.close();
  }

  close(): void {
    this.backdrop.classList.add("hidden");
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains("hidden");
  }

  private renderDetection(det: TexDetectionResult | null): void {
    this.detectionList.innerHTML = "";
    if (!det) {
      this.detectionList.textContent = "Detection pending…";
      return;
    }

    const summary = document.createElement("div");
    summary.className = det.available ? "tex-status-ok" : "tex-status-none";
    summary.textContent = det.available
      ? `${det.distribution} detected (preferred: ${det.preferredEngine ?? "none"} + dvisvgm)`
      : "No native TeX engine + dvisvgm found on PATH or standard install folders. Built-in KaTeX/MathJax works offline.";
    this.detectionList.appendChild(summary);

    const grid = document.createElement("div");
    grid.className = "tex-bin-grid";
    const bins = [
      ["xelatex", det.xelatex],
      ["latex", det.latex],
      ["pdflatex", det.pdflatex],
      ["dvisvgm", det.dvisvgm],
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

      grid.appendChild(nameEl);
      grid.appendChild(pathEl);
    }

    this.detectionList.appendChild(grid);
  }
}

function normalizeHex(raw: string, fallback: string): string {
  const val = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(val)) {
    return val.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(val)) {
    return `#${val[1]}${val[1]}${val[2]}${val[2]}${val[3]}${val[3]}`.toLowerCase();
  }
  return fallback;
}
