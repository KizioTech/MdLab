import type { LayoutPreset, SplitOrientation, ThemeId, ViewMode } from "../types";
import { THEME_OPTIONS } from "../themes/themeManager";

export interface TopBarCallbacks {
  onToggleSidebar: () => void;
  onToggleToc: () => void;
  onNewFile: () => void;
  onNewFromTemplate: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onCloseWorkspace: () => void;
  onSelectRecentProject: (path: string) => void;
  onSaveFile: () => void;
  onOpenSample: () => void;
  onOpenQuickSwitcher: () => void;
  onOpenExport: () => void;
  onOpenPrintPreview: () => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onToggleAutosave: () => void;
  onToggleSplitOrientation: () => void;
  onChangeMode: (mode: ViewMode) => void;
  onChangeTheme: (theme: ThemeId) => void;
  onChangeLayoutPreset: (preset: LayoutPreset) => void;
}

function svgIcon(paths: string, viewBox = "0 0 20 20"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.65");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.innerHTML = paths;
  return svg;
}

const ICONS = {
  sidebar: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M8 4v12"/>',
  toc: '<path d="M4 5h12M4 10h9M4 15h11"/>',
  newFile: '<path d="M6 3h5l4 4v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M11 3v4h4"/><path d="M10 10v4M8 12h4"/>',
  openFile: '<path d="M5 4h5l4 4v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M10 4v4h4"/>',
  openFolder: '<path d="M3 6a1.5 1.5 0 0 1 1.5-1.5H8l1.6 1.8h5.9A1.5 1.5 0 0 1 17 7.8v6.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5V6z"/>',
  save: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3h7.4L16 6.1V15.5A1.5 1.5 0 0 1 14.5 17h-9A1.5 1.5 0 0 1 4 15.5v-11z"/><path d="M7 3v4h5V3"/><rect x="7" y="11" width="6" height="6"/>',
  sample: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H10v13H6.5A2.5 2.5 0 0 0 4 18V5.5z"/><path d="M16 5.5A2.5 2.5 0 0 0 13.5 3H10v13h3.5A2.5 2.5 0 0 1 16 18V5.5z"/>',
  search: '<circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5 16.5 16.5"/>',
  exportDoc: '<path d="M10 13V4M6.5 7.5 10 4l3.5 3.5"/><path d="M4 13v2.5A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5V13"/>',
  print: '<path d="M6 7V3h8v4"/><rect x="4" y="7" width="12" height="6" rx="1.5"/><path d="M6 11h8v6H6z"/>',
  about: '<circle cx="10" cy="10" r="7"/><path d="M10 9v4M10 6.5h.01"/>',
  settings: '<circle cx="10" cy="10" r="2.7"/><path d="M10 3v2M10 15v2M3 10h2M15 10h2M5.1 5.1l1.4 1.4M13.5 13.5l1.4 1.4M14.9 5.1l-1.4 1.4M6.5 13.5l-1.4 1.4"/>',
  splitVert: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M10 4v12"/>',
  splitHoriz: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3 10h14"/>',
};

/**
 * Clean, spacious two-row top header:
 * - Row 1: Quick Access (Sidebar, AutoSave, File actions, Recent Projects) + Centered Title + Search/Export/Settings/Outline
 * - Row 2: Workspace View Strip (Sample, Layout Preset, Theme selector | View Mode segmented pill + Split orientation)
 */
export class TopBar {
  readonly element: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly statusTagEl: HTMLElement;
  private readonly dirtyDotEl: HTMLElement;
  private readonly modeButtons = new Map<ViewMode, HTMLButtonElement>();
  private readonly saveButton: HTMLButtonElement;
  private readonly sidebarButton: HTMLButtonElement;
  private readonly tocButton: HTMLButtonElement;
  private readonly autosaveSwitch: HTMLButtonElement;
  private readonly splitOrientButton: HTMLButtonElement;
  private readonly recentSelect: HTMLSelectElement;
  private readonly themeSelect: HTMLSelectElement;
  private readonly presetSelect: HTMLSelectElement;

  constructor(callbacks: TopBarCallbacks) {
    this.element = document.createElement("header");
    this.element.className = "topbar-shell";

    // === ROW 1: Quick Access + Title + Utility ===
    const row1 = document.createElement("div");
    row1.className = "topbar-row topbar-primary";

    const leftGroup = document.createElement("div");
    leftGroup.className = "topbar-group";

    this.sidebarButton = this.createIconBtn(
      ICONS.sidebar,
      "Toggle Project Sidebar (Ctrl+B)",
      callbacks.onToggleSidebar,
    );
    leftGroup.appendChild(this.sidebarButton);

    const autosaveWrap = document.createElement("div");
    autosaveWrap.className = "autosave-wrap";
    const autosaveLabel = document.createElement("span");
    autosaveLabel.className = "autosave-label";
    autosaveLabel.textContent = "AutoSave";
    this.autosaveSwitch = document.createElement("button");
    this.autosaveSwitch.type = "button";
    this.autosaveSwitch.className = "toggle-switch";
    this.autosaveSwitch.setAttribute("role", "switch");
    this.autosaveSwitch.setAttribute("aria-checked", "false");
    this.autosaveSwitch.setAttribute("aria-label", "AutoSave");
    this.autosaveSwitch.title = "Toggle AutoSave";
    this.autosaveSwitch.innerHTML = '<span class="toggle-knob"></span>';
    this.autosaveSwitch.addEventListener("click", callbacks.onToggleAutosave);
    autosaveWrap.appendChild(autosaveLabel);
    autosaveWrap.appendChild(this.autosaveSwitch);
    leftGroup.appendChild(autosaveWrap);

    const divider = document.createElement("span");
    divider.className = "topbar-divider";
    leftGroup.appendChild(divider);

    leftGroup.appendChild(
      this.createIconBtn(ICONS.newFile, "New File (Ctrl+N)", callbacks.onNewFile),
    );
    leftGroup.appendChild(
      this.createIconBtn(
        '<rect x="4" y="4" width="12" height="12" rx="2"/><path d="M4 8.5h12M8.5 8.5V16"/>',
        "New from Template… (Ctrl+Shift+N)",
        callbacks.onNewFromTemplate,
      ),
    );
    leftGroup.appendChild(
      this.createIconBtn(ICONS.openFile, "Open File… (Ctrl+O)", callbacks.onOpenFile),
    );
    leftGroup.appendChild(
      this.createIconBtn(ICONS.openFolder, "Open Folder… (Ctrl+Shift+O)", callbacks.onOpenFolder),
    );

    this.saveButton = this.createIconBtn(ICONS.save, "Save (Ctrl+S)", callbacks.onSaveFile);
    leftGroup.appendChild(this.saveButton);

    this.recentSelect = document.createElement("select");
    this.recentSelect.className = "tb-select tb-select-projects";
    this.recentSelect.title = "Switch recent project";
    this.recentSelect.setAttribute("aria-label", "Recent projects");
    this.recentSelect.addEventListener("change", () => {
      const val = this.recentSelect.value;
      if (val === "__close__") {
        callbacks.onCloseWorkspace();
      } else if (val) {
        callbacks.onSelectRecentProject(val);
      }
    });
    leftGroup.appendChild(this.recentSelect);

    const centerGroup = document.createElement("div");
    centerGroup.className = "topbar-title";

    this.dirtyDotEl = document.createElement("span");
    this.dirtyDotEl.className = "dirty-indicator";
    this.dirtyDotEl.title = "Unsaved changes";
    this.dirtyDotEl.textContent = "●";
    this.dirtyDotEl.hidden = true;

    this.titleEl = document.createElement("span");
    this.titleEl.className = "doc-name";
    this.titleEl.textContent = "sample.md";

    this.statusTagEl = document.createElement("span");
    this.statusTagEl.className = "doc-status-tag";

    centerGroup.appendChild(this.dirtyDotEl);
    centerGroup.appendChild(this.titleEl);
    centerGroup.appendChild(this.statusTagEl);

    const rightGroup = document.createElement("div");
    rightGroup.className = "topbar-group";

    const searchPill = document.createElement("button");
    searchPill.type = "button";
    searchPill.className = "search-pill";
    searchPill.title = "Quick Switcher (Ctrl+P)";
    searchPill.addEventListener("click", callbacks.onOpenQuickSwitcher);
    searchPill.appendChild(svgIcon(ICONS.search));
    const searchText = document.createElement("span");
    searchText.className = "search-pill-text";
    searchText.textContent = "Search files…";
    const searchKbd = document.createElement("kbd");
    searchKbd.textContent = "Ctrl+P";
    searchPill.appendChild(searchText);
    searchPill.appendChild(searchKbd);
    rightGroup.appendChild(searchPill);

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "qa-pill-btn";
    exportBtn.title = "Export, Batch, Merge & Split (Ctrl+E)";
    exportBtn.appendChild(svgIcon(ICONS.exportDoc));
    const exportLbl = document.createElement("span");
    exportLbl.textContent = "Export";
    exportBtn.appendChild(exportLbl);
    exportBtn.addEventListener("click", callbacks.onOpenExport);
    rightGroup.appendChild(exportBtn);

    const printBtn = document.createElement("button");
    printBtn.type = "button";
    printBtn.className = "qa-pill-btn";
    printBtn.title = "Print Preview (equations & project print CSS)";
    printBtn.appendChild(svgIcon(ICONS.print));
    const printLbl = document.createElement("span");
    printLbl.textContent = "Print";
    printBtn.appendChild(printLbl);
    printBtn.addEventListener("click", callbacks.onOpenPrintPreview);
    rightGroup.appendChild(printBtn);

    rightGroup.appendChild(
      this.createIconBtn(ICONS.about, "About, Release Notes & Credits", callbacks.onOpenAbout),
    );

    rightGroup.appendChild(
      this.createIconBtn(ICONS.settings, "Settings (Ctrl+,)", callbacks.onOpenSettings),
    );

    this.tocButton = this.createIconBtn(
      ICONS.toc,
      "Toggle Table of Contents (Ctrl+Shift+L)",
      callbacks.onToggleToc,
    );
    rightGroup.appendChild(this.tocButton);

    row1.appendChild(leftGroup);
    row1.appendChild(centerGroup);
    row1.appendChild(rightGroup);

    // === ROW 2: Workspace Appearance & View Mode Bar ===
    const row2 = document.createElement("div");
    row2.className = "topbar-row topbar-secondary";

    const row2Left = document.createElement("div");
    row2Left.className = "topbar-group";

    const sampleBtn = document.createElement("button");
    sampleBtn.type = "button";
    sampleBtn.className = "nav-pill-btn";
    sampleBtn.title = "Open bundled sample.md";
    sampleBtn.appendChild(svgIcon(ICONS.sample));
    const sampleLbl = document.createElement("span");
    sampleLbl.textContent = "Sample";
    sampleBtn.appendChild(sampleLbl);
    sampleBtn.addEventListener("click", callbacks.onOpenSample);
    row2Left.appendChild(sampleBtn);

    this.presetSelect = document.createElement("select");
    this.presetSelect.className = "tb-select tb-select-compact";
    this.presetSelect.title = "Layout preset";
    this.presetSelect.setAttribute("aria-label", "Layout preset");
    this.presetSelect.innerHTML = `
      <option value="developer">Layout: Developer</option>
      <option value="writer">Layout: Writer</option>
      <option value="reader">Layout: Reader</option>
      <option value="dashboard">Layout: Dashboard</option>
    `;
    this.presetSelect.addEventListener("change", () => {
      callbacks.onChangeLayoutPreset(this.presetSelect.value as LayoutPreset);
    });
    row2Left.appendChild(this.presetSelect);

    this.themeSelect = document.createElement("select");
    this.themeSelect.className = "tb-select tb-select-compact";
    this.themeSelect.title = "Color theme";
    this.themeSelect.setAttribute("aria-label", "Color theme");
    for (const t of THEME_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = `Theme: ${t.label}`;
      this.themeSelect.appendChild(opt);
    }
    this.themeSelect.addEventListener("change", () => {
      callbacks.onChangeTheme(this.themeSelect.value as ThemeId);
    });
    row2Left.appendChild(this.themeSelect);

    const row2Right = document.createElement("div");
    row2Right.className = "topbar-group";

    this.splitOrientButton = this.createIconBtn(
      ICONS.splitVert,
      "Toggle Vertical / Horizontal Split",
      callbacks.onToggleSplitOrientation,
    );
    row2Right.appendChild(this.splitOrientButton);

    const modeGroup = document.createElement("div");
    modeGroup.className = "mode-switcher";
    modeGroup.setAttribute("role", "group");
    modeGroup.setAttribute("aria-label", "View mode");

    const modes: Array<{ mode: ViewMode; label: string; title: string }> = [
      { mode: "code", label: "Code", title: "Code mode (Ctrl+1)" },
      { mode: "split", label: "Split", title: "Split mode (Ctrl+2)" },
      { mode: "preview", label: "Preview", title: "Preview mode (Ctrl+3)" },
    ];

    for (const item of modes) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mode-btn";
      btn.textContent = item.label;
      btn.title = item.title;
      btn.addEventListener("click", () => callbacks.onChangeMode(item.mode));
      this.modeButtons.set(item.mode, btn);
      modeGroup.appendChild(btn);
    }

    row2Right.appendChild(modeGroup);

    row2.appendChild(row2Left);
    row2.appendChild(row2Right);

    this.element.appendChild(row1);
    this.element.appendChild(row2);
  }

  private createIconBtn(iconPath: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "qa-icon-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.appendChild(svgIcon(iconPath));
    btn.addEventListener("click", onClick);
    return btn;
  }

  updateDocumentInfo(name: string, path: string | null, isDirty: boolean, isSample: boolean): void {
    this.titleEl.textContent = name;
    this.titleEl.title = path ?? name;
    this.dirtyDotEl.hidden = !isDirty;
    if (isDirty) {
      this.statusTagEl.textContent = "— Modified";
    } else if (isSample) {
      this.statusTagEl.textContent = "— Sample";
    } else if (!path) {
      this.statusTagEl.textContent = "— Unsaved";
    } else {
      this.statusTagEl.textContent = "";
    }
    this.saveButton.disabled = !isDirty && path !== null;
    this.saveButton.classList.toggle("dirty-save", isDirty);
  }

  updateRecentProjects(projects: string[], currentProject: string | null): void {
    this.recentSelect.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = projects.length > 0 || currentProject ? "Workspace…" : "No Workspace";
    this.recentSelect.appendChild(placeholder);

    if (currentProject) {
      const closeOpt = document.createElement("option");
      closeOpt.value = "__close__";
      closeOpt.textContent = "Close Current Workspace";
      this.recentSelect.appendChild(closeOpt);
    }

    for (const proj of projects) {
      const opt = document.createElement("option");
      opt.value = proj;
      const folderName = proj.split(/[\\/]/).filter(Boolean).pop() ?? proj;
      opt.textContent = folderName;
      opt.title = proj;
      if (proj === currentProject) {
        opt.selected = true;
      }
      this.recentSelect.appendChild(opt);
    }
    this.recentSelect.disabled = projects.length === 0 && !currentProject;
  }

  setTheme(theme: ThemeId): void {
    this.themeSelect.value = theme;
  }

  setLayoutPreset(preset: LayoutPreset): void {
    this.presetSelect.value = preset;
  }

  setSidebarVisible(visible: boolean): void {
    this.sidebarButton.classList.toggle("active", visible);
    this.sidebarButton.setAttribute("aria-pressed", String(visible));
  }

  setTocVisible(visible: boolean): void {
    this.tocButton.classList.toggle("active", visible);
    this.tocButton.setAttribute("aria-pressed", String(visible));
  }

  setAutosave(enabled: boolean): void {
    this.autosaveSwitch.classList.toggle("checked", enabled);
    this.autosaveSwitch.setAttribute("aria-checked", String(enabled));
  }

  setSplitOrientation(orientation: SplitOrientation): void {
    this.splitOrientButton.innerHTML = "";
    this.splitOrientButton.appendChild(
      svgIcon(orientation === "vertical" ? ICONS.splitVert : ICONS.splitHoriz),
    );
  }

  setViewMode(mode: ViewMode): void {
    for (const [m, btn] of this.modeButtons.entries()) {
      const active = m === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    this.splitOrientButton.disabled = mode !== "split";
  }
}
