import {
  COMMAND_TABS,
  type CommandDefinition,
  type CommandRegistry,
  type CommandTab,
} from "../commands/registry";
import { searchCommands, type CommandSearchHit } from "../commands/search";
import { selectCollapsedGroups, type GroupLayoutMetric } from "../commands/responsive";

export interface RibbonOptions {
  commands: CommandRegistry;
  onSelectRecentProject: (path: string) => void;
  onCollapsedChange?: (collapsed: boolean) => void;
  onExitFocus?: () => void;
}

/** Commands pinned to the title bar, in order. */
const QUICK_ACCESS_LEFT = ["workspace.sidebar", "file.save", "home.undo", "home.redo", "app.autosave"];
const QUICK_ACCESS_RIGHT = ["workspace.quickSwitcher", "file.export"];

type ButtonVariant = "large" | "small" | "icon" | "segment";

interface ButtonControl {
  id: string;
  element: HTMLButtonElement;
  label?: HTMLElement;
  icon?: HTMLElement;
  iconSize: number;
}

interface DropdownControl {
  group: string;
  trigger: HTMLButtonElement;
  labelEl: HTMLElement;
  commands: CommandDefinition[];
}

const SVG_NS = "http://www.w3.org/2000/svg";

function iconSvg(body: string, viewBox: string, size: number): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.65");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = body;
  return svg;
}

function chevron(): SVGSVGElement {
  return iconSvg('<path d="m4 6 4 4 4-4"/>', "0 0 16 16", 12);
}

/**
 * Office-style ribbon: a title bar with quick-access commands and the document
 * name, a tab strip, and one body per tab built from the command registry.
 * Every button is a registry command, so enablement, toggles and icons stay in
 * one place.
 */
export class Ribbon {
  readonly element: HTMLElement;
  private readonly commands: CommandRegistry;
  private readonly onSelectRecentProject: (path: string) => void;
  private readonly onCollapsedChange?: (collapsed: boolean) => void;
  private readonly onExitFocus?: () => void;

  private readonly tabStrip: HTMLElement;
  private readonly collapseButton: HTMLButtonElement;
  private readonly panels = new Map<CommandTab, HTMLElement>();
  private readonly panelGroups = new Map<
    CommandTab,
    Array<{ element: HTMLElement; group: string; collapsible: boolean }>
  >();
  private readonly tabButtons = new Map<CommandTab, HTMLButtonElement>();
  private readonly bodyEl: HTMLElement;
  private resizeRaf: number | null = null;
  private readonly controls: ButtonControl[] = [];
  private readonly dropdowns: DropdownControl[] = [];

  private readonly titleEl: HTMLElement;
  private readonly dirtyDotEl: HTMLElement;
  private readonly statusTagEl: HTMLElement;

  private readonly recentTrigger: HTMLButtonElement;
  private readonly recentLabel: HTMLElement;
  private readonly cmdSearchWrap: HTMLElement;
  private readonly cmdSearchInput: HTMLInputElement;
  private cmdResultsEl: HTMLElement | null = null;
  private cmdSearchHits: CommandSearchHit[] = [];
  private cmdSearchSelected = 0;
  private recentProjects: string[] = [];
  private currentProject: string | null = null;

  private activeTab: CommandTab = "home";
  private collapsed = false;
  private presetMinimized = false;
  private openMenuEl: HTMLElement | null = null;
  private openMenuTrigger: HTMLElement | null = null;

  constructor(options: RibbonOptions) {
    this.commands = options.commands;
    this.onSelectRecentProject = options.onSelectRecentProject;
    this.onCollapsedChange = options.onCollapsedChange;
    this.onExitFocus = options.onExitFocus;

    this.element = document.createElement("header");
    this.element.className = "ribbon";

    // --- Title bar ---
    const titleBar = document.createElement("div");
    titleBar.className = "ribbon-titlebar";

    const left = document.createElement("div");
    left.className = "ribbon-qa";
    for (const id of QUICK_ACCESS_LEFT) {
      if (id === "app.autosave") {
        left.appendChild(this.createAutosavePill());
      } else {
        const control = this.createButton(this.commands.require(id), "icon");
        left.appendChild(control.element);
      }
    }
    titleBar.appendChild(left);

    const doc = document.createElement("div");
    doc.className = "ribbon-doc";

    this.dirtyDotEl = document.createElement("span");
    this.dirtyDotEl.className = "ribbon-dirty-dot";
    this.dirtyDotEl.title = "Unsaved changes";
    this.dirtyDotEl.textContent = "●";
    this.dirtyDotEl.hidden = true;

    this.titleEl = document.createElement("span");
    this.titleEl.className = "ribbon-doc-name";
    this.titleEl.textContent = "No file open";

    this.statusTagEl = document.createElement("span");
    this.statusTagEl.className = "ribbon-doc-tag";

    doc.append(this.dirtyDotEl, this.titleEl, this.statusTagEl);
    titleBar.appendChild(doc);

    const right = document.createElement("div");
    right.className = "ribbon-qa ribbon-qa-right";

    const search = this.createButton(this.commands.require("workspace.quickSwitcher"), "icon");
    search.element.classList.add("ribbon-search-btn");
    search.element.append(
      this.buildSearchLabel(),
    );
    right.appendChild(search.element);

    this.cmdSearchWrap = document.createElement("div");
    this.cmdSearchWrap.className = "ribbon-cmd-search";
    const cmdIcon = document.createElement("span");
    cmdIcon.className = "ribbon-cmd-search-icon";
    cmdIcon.appendChild(iconSvg('<circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5 16.5 16.5"/>', "0 0 20 20", 13));
    this.cmdSearchInput = document.createElement("input");
    this.cmdSearchInput.type = "search";
    this.cmdSearchInput.className = "ribbon-cmd-input";
    this.cmdSearchInput.placeholder = "Search commands… (Ctrl+Shift+P)";
    this.cmdSearchInput.setAttribute("aria-label", "Search commands");
    this.cmdSearchInput.setAttribute("aria-haspopup", "listbox");
    this.cmdSearchInput.setAttribute("aria-expanded", "false");
    this.cmdSearchInput.addEventListener("focus", () => this.openCommandSearchResults());
    this.cmdSearchInput.addEventListener("input", () => {
      this.cmdSearchSelected = 0;
      this.openCommandSearchResults();
    });
    this.cmdSearchInput.addEventListener("keydown", (event) => this.handleCommandSearchKey(event));
    this.cmdSearchWrap.append(cmdIcon, this.cmdSearchInput);
    right.appendChild(this.cmdSearchWrap);

    for (const id of QUICK_ACCESS_RIGHT.filter((qid) => qid !== "workspace.quickSwitcher")) {
      const control = this.createButton(this.commands.require(id), "icon");
      right.appendChild(control.element);
    }

    const recentWrap = document.createElement("div");
    recentWrap.className = "ribbon-dropdown";
    this.recentTrigger = document.createElement("button");
    this.recentTrigger.type = "button";
    this.recentTrigger.className = "ribbon-btn ribbon-btn-small ribbon-recent-trigger";
    this.recentTrigger.setAttribute("aria-haspopup", "menu");
    this.recentTrigger.setAttribute("aria-expanded", "false");
    this.recentTrigger.title = "Switch recent project";
    this.recentLabel = document.createElement("span");
    this.recentLabel.className = "ribbon-btn-label";
    this.recentLabel.textContent = "Workspace";
    this.recentTrigger.append(this.recentLabel, chevron());
    this.recentTrigger.addEventListener("click", () => this.toggleRecentMenu());
    recentWrap.appendChild(this.recentTrigger);

    right.appendChild(recentWrap);
    titleBar.appendChild(right);
    this.element.appendChild(titleBar);

    // --- Tab strip ---
    this.tabStrip = document.createElement("div");
    this.tabStrip.className = "ribbon-tabs";
    this.tabStrip.setAttribute("role", "tablist");
    this.tabStrip.setAttribute("aria-label", "Ribbon tabs");

    for (const tab of COMMAND_TABS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ribbon-tab";
      button.dataset.tab = tab.id;
      button.textContent = tab.label;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", `ribbon-panel-${tab.id}`);
      button.setAttribute("aria-selected", "false");
      button.title = `${tab.label} tab (double-click to collapse or expand ribbon)`;
      button.tabIndex = -1;
      button.addEventListener("click", () => {
        if (this.collapsed && this.presetMinimized) {
          this.presetMinimized = false;
          this.setCollapsed(false, false);
        }
        this.setActiveTab(tab.id);
      });
      button.addEventListener("dblclick", () => this.toggleCollapsed(true));
      button.addEventListener("keydown", (event) => this.handleTabKey(event, tab.id));
      this.tabButtons.set(tab.id, button);
      this.tabStrip.appendChild(button);
    }

    const tabActions = document.createElement("div");
    tabActions.className = "ribbon-tab-actions";

    this.collapseButton = document.createElement("button");
    this.collapseButton.type = "button";
    this.collapseButton.className = "ribbon-btn ribbon-btn-icon ribbon-collapse-btn";
    this.collapseButton.setAttribute("aria-expanded", "true");
    this.collapseButton.addEventListener("click", () => this.toggleCollapsed(true));
    this.updateCollapseButton();
    tabActions.appendChild(this.collapseButton);

    const settingsControl = this.createButton(this.commands.require("app.settings"), "icon");
    tabActions.appendChild(settingsControl.element);

    this.tabStrip.appendChild(tabActions);
    this.element.appendChild(this.tabStrip);

    // --- Bodies ---
    this.bodyEl = document.createElement("div");
    this.bodyEl.className = "ribbon-body";

    for (const tab of COMMAND_TABS) {
      const panel = document.createElement("div");
      panel.className = "ribbon-panel";
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-label", tab.label);
      panel.id = `ribbon-panel-${tab.id}`;
      this.buildPanel(panel, tab.id);
      this.panels.set(tab.id, panel);
      this.bodyEl.appendChild(panel);
    }
    this.element.appendChild(this.bodyEl);

    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(() => this.scheduleResponsiveLayout());
      observer.observe(this.bodyEl);
    }
    window.addEventListener("resize", () => this.scheduleResponsiveLayout());

    this.commands.subscribe(() => this.sync());
    this.element.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !this.openMenuEl) {
        this.onExitFocus?.();
      }
    });
    this.setActiveTab("home");
    this.sync();
    this.scheduleResponsiveLayout();
  }

  // --- Public API used by main.ts ---

  isCollapsed(): boolean {
    return this.collapsed;
  }

  /**
   * Minimizes the ribbon for Reader/Dashboard presets without changing the user's
   * persisted collapse setting; clicking any tab or the expand chevron restores it.
   */
  setPresetMinimized(minimized: boolean): void {
    this.presetMinimized = minimized;
    if (minimized) {
      this.setCollapsed(true, false);
    }
  }

  setCollapsed(collapsed: boolean, notify = false): void {
    this.collapsed = collapsed;
    if (!collapsed) {
      this.presetMinimized = false;
    }
    this.element.classList.toggle("ribbon-collapsed", collapsed);
    this.updateCollapseButton();
    if (collapsed) {
      this.closeMenu();
    } else {
      this.scheduleResponsiveLayout();
    }
    if (notify) {
      this.onCollapsedChange?.(collapsed);
    }
  }

  toggleCollapsed(notify = true): void {
    this.setCollapsed(!this.collapsed, notify);
  }

  private updateCollapseButton(): void {
    const icon = this.collapsed
      ? '<path d="m4 6 4 4 4-4"/>'
      : '<path d="m4 10 4-4 4 4"/>';
    this.collapseButton.replaceChildren(iconSvg(icon, "0 0 16 16", 13));
    const title = this.collapsed ? "Expand ribbon (double-click any tab)" : "Collapse ribbon (double-click any tab)";
    this.collapseButton.title = title;
    this.collapseButton.setAttribute("aria-label", title);
    this.collapseButton.setAttribute("aria-expanded", String(!this.collapsed));
  }

  private createAutosavePill(): HTMLElement {
    const command = this.commands.require("app.autosave");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.command = command.id;
    button.className = "ribbon-btn ribbon-btn-small ribbon-autosave-btn";
    button.setAttribute("aria-pressed", "false");

    const dot = document.createElement("span");
    dot.className = "ribbon-autosave-dot";
    dot.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "ribbon-btn-label";
    label.textContent = "AutoSave";

    button.append(dot, label);
    button.addEventListener("click", () => {
      this.commands.execute(command.id);
      this.closeMenu();
    });
    this.controls.push({ id: command.id, element: button, label, iconSize: 15 });
    return button;
  }

  setActiveTab(tab: CommandTab): void {
    this.activeTab = tab;
    for (const [id, button] of this.tabButtons) {
      const active = id === tab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    for (const [id, panel] of this.panels) {
      panel.classList.toggle("hidden", id !== tab);
    }
    this.closeMenu();
    this.scheduleResponsiveLayout();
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
    this.sync();
  }

  setRecentProjects(projects: string[], currentProject: string | null): void {
    this.recentProjects = [...projects];
    this.currentProject = currentProject;
    const currentName = currentProject
      ? (currentProject.split(/[\\/]/).filter(Boolean).pop() ?? currentProject)
      : "Workspace";
    this.recentLabel.textContent = currentName;
    this.recentTrigger.title = currentProject
      ? `Current workspace: ${currentProject}`
      : "Switch recent project";
    this.recentTrigger.classList.toggle("has-project", currentProject !== null);
  }

  // --- Building blocks ---

  private buildSearchLabel(): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "ribbon-search-text";
    const text = document.createElement("span");
    text.textContent = "Search files…";
    const kbd = document.createElement("kbd");
    kbd.textContent = "Ctrl+P";
    wrap.append(text, kbd);
    return wrap;
  }

  private buildPanel(panel: HTMLElement, tab: CommandTab): void {
    const commands = this.commands.inTab(tab).filter((command) => !command.placement?.hiddenInTab);
    if (commands.length === 0) {
      return;
    }

    // Preserve catalogue order while grouping by the command's group heading.
    const groups = new Map<string, CommandDefinition[]>();
    for (const command of commands) {
      const list = groups.get(command.group);
      if (list) {
        list.push(command);
      } else {
        groups.set(command.group, [command]);
      }
    }

    const builtGroups: Array<{ element: HTMLElement; group: string; collapsible: boolean }> = [];
    for (const [group, groupCommands] of groups) {
      const { element, collapsible } = this.buildGroup(group, groupCommands);
      panel.appendChild(element);
      builtGroups.push({ element, group, collapsible });
    }

    if (tab === "file") {
      const recentGroup = this.buildRecentProjectsGroup();
      panel.appendChild(recentGroup);
      builtGroups.push({ element: recentGroup, group: "Recent", collapsible: false });
    }
    this.panelGroups.set(tab, builtGroups);
  }

  private buildRecentProjectsGroup(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "ribbon-group";
    wrap.dataset.group = "Recent";

    const items = document.createElement("div");
    items.className = "ribbon-group-items";

    const triggerWrap = document.createElement("div");
    triggerWrap.className = "ribbon-dropdown";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "ribbon-btn ribbon-btn-small ribbon-dropdown-trigger";
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.title = "Recent projects";
    const label = document.createElement("span");
    label.className = "ribbon-btn-label";
    label.textContent = "Recent Projects";
    trigger.append(label, chevron());
    trigger.addEventListener("click", () => {
      if (this.openMenuTrigger === trigger) {
        this.closeMenu();
      } else {
        this.openRecentMenuFor(trigger);
      }
    });
    triggerWrap.appendChild(trigger);
    items.appendChild(triggerWrap);

    const groupLabel = document.createElement("span");
    groupLabel.className = "ribbon-group-label";
    groupLabel.textContent = "Recent";
    wrap.append(items, groupLabel);
    return wrap;
  }

  private buildGroup(
    group: string,
    commands: CommandDefinition[],
  ): { element: HTMLElement; collapsible: boolean } {
    const wrap = document.createElement("div");
    wrap.className = "ribbon-group";
    wrap.dataset.group = group;

    const items = document.createElement("div");
    items.className = "ribbon-group-items";

    const mode = commands.some((command) => command.placement?.dropdown)
      ? "dropdown"
      : commands.some((command) => command.placement?.segmented)
        ? "segmented"
        : "buttons";

    if (mode === "dropdown") {
      items.appendChild(this.buildDropdown(group, commands));
    } else if (mode === "segmented") {
      const segmented = document.createElement("div");
      segmented.className = "ribbon-segmented";
      segmented.setAttribute("role", "group");
      segmented.setAttribute("aria-label", group);
      for (const command of commands) {
        segmented.appendChild(this.createButton(command, "segment").element);
      }
      items.appendChild(segmented);
    } else {
      let column: HTMLElement | null = null;
      for (const command of commands) {
        const variant: ButtonVariant =
          command.placement?.size === "large" ? "large" : "small";
        if (variant === "large") {
          column = null;
          items.appendChild(this.createButton(command, "large").element);
          continue;
        }
        if (!column) {
          column = document.createElement("div");
          column.className = "ribbon-group-col";
          items.appendChild(column);
          column.dataset.count = "0";
        }
        column.appendChild(this.createButton(command, "small").element);
        const count = Number(column.dataset.count ?? "0") + 1;
        column.dataset.count = String(count);
        if (count >= 3) {
          column = null;
        }
      }
    }

    wrap.appendChild(items);

    const collapsible = mode !== "dropdown";
    if (collapsible) {
      const compactWrap = document.createElement("div");
      compactWrap.className = "ribbon-group-compact";
      const compactTrigger = document.createElement("button");
      compactTrigger.type = "button";
      compactTrigger.className = "ribbon-btn ribbon-btn-small ribbon-dropdown-trigger ribbon-group-compact-btn";
      compactTrigger.setAttribute("aria-haspopup", "menu");
      compactTrigger.setAttribute("aria-expanded", "false");
      compactTrigger.title = `${group} commands`;
      const compactLabel = document.createElement("span");
      compactLabel.className = "ribbon-btn-label";
      compactLabel.textContent = group;
      compactTrigger.append(compactLabel, chevron());
      compactTrigger.addEventListener("click", () => {
        if (this.openMenuTrigger === compactTrigger) {
          this.closeMenu();
        } else {
          this.openDropdownMenu(compactTrigger, commands);
        }
      });
      compactWrap.appendChild(compactTrigger);
      wrap.appendChild(compactWrap);
    }

    const label = document.createElement("span");
    label.className = "ribbon-group-label";
    label.textContent = group;
    wrap.appendChild(label);
    return { element: wrap, collapsible };
  }

  private scheduleResponsiveLayout(): void {
    if (this.resizeRaf !== null) {
      window.cancelAnimationFrame(this.resizeRaf);
    }
    this.resizeRaf = window.requestAnimationFrame(() => {
      this.resizeRaf = null;
      this.updateResponsiveLayout();
    });
  }

  private updateResponsiveLayout(): void {
    if (this.collapsed) {
      return;
    }
    const panel = this.panels.get(this.activeTab);
    const entries = this.panelGroups.get(this.activeTab);
    if (!panel || !entries || entries.length === 0) {
      return;
    }

    const available = panel.clientWidth - 16;
    if (available <= 0) {
      return;
    }

    for (const entry of entries) {
      entry.element.classList.remove("is-collapsed");
    }

    const metrics: GroupLayoutMetric[] = entries.map((entry) => {
      const expandedWidth = Math.ceil(entry.element.getBoundingClientRect().width);
      const compactWidth = Math.min(
        expandedWidth,
        Math.max(82, entry.group.length * 7 + 44),
      );
      return {
        group: entry.group,
        expandedWidth,
        compactWidth,
        collapsible: entry.collapsible,
      };
    });

    const toCollapse = selectCollapsedGroups(available, metrics, 2);
    for (const entry of entries) {
      entry.element.classList.toggle("is-collapsed", toCollapse.has(entry.group));
    }
  }

  private buildDropdown(group: string, commands: CommandDefinition[]): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "ribbon-dropdown";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "ribbon-btn ribbon-btn-small ribbon-dropdown-trigger";
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.title = group;

    const label = document.createElement("span");
    label.className = "ribbon-btn-label";
    label.textContent = group;
    trigger.append(label, chevron());
    trigger.addEventListener("click", () => {
      if (this.openMenuTrigger === trigger) {
        this.closeMenu();
      } else {
        this.openDropdownMenu(trigger, commands);
      }
    });

    wrap.appendChild(trigger);
    this.dropdowns.push({ group, trigger, labelEl: label, commands });
    return wrap;
  }

  private createButton(command: CommandDefinition, variant: ButtonVariant): ButtonControl {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.command = command.id;
    button.className = `ribbon-btn ribbon-btn-${variant}`;

    const control: ButtonControl = { id: command.id, element: button, iconSize: 15 };

    const icon = this.commands.icon(command.id);
    if (icon) {
      const size = variant === "large" ? 22 : variant === "icon" ? 16 : 15;
      const iconHost = document.createElement("span");
      iconHost.className = "ribbon-icon";
      iconHost.appendChild(iconSvg(icon.body, icon.viewBox, size));
      control.icon = iconHost;
      control.iconSize = size;
      button.appendChild(iconHost);
    }

    if (variant !== "icon") {
      const label = document.createElement("span");
      label.className = "ribbon-btn-label";
      label.textContent = this.labelFor(command, variant);
      control.label = label;
      button.appendChild(label);
    }

    if (command.kind === "toggle" || command.kind === "radio") {
      button.setAttribute("aria-pressed", "false");
    }

    button.addEventListener("click", () => {
      this.commands.execute(command.id);
      this.closeMenu();
    });

    if (variant === "icon") {
      button.setAttribute("aria-label", this.commands.tooltip(command.id));
    }

    this.controls.push(control);
    return control;
  }

  private labelFor(command: CommandDefinition, variant: ButtonVariant): string {
    if (command.placement?.short) {
      return command.placement.short;
    }
    if (variant === "large" && command.label.length > 20) {
      return command.label.split(" ")[0] ?? command.label;
    }
    return command.label;
  }

  // --- State sync ---

  private sync(): void {
    this.closeMenu();
    for (const control of this.controls) {
      const command = this.commands.get(control.id);
      if (!command) {
        continue;
      }
      const available = this.commands.isEnabled(control.id);
      control.element.disabled = !available;
      control.element.title = available
        ? this.commands.tooltip(control.id)
        : this.commands.disabledTooltip(control.id);
      const checked = this.commands.isChecked(control.id);
      control.element.classList.toggle("active", checked);
      if (command.kind === "toggle" || command.kind === "radio") {
        control.element.setAttribute("aria-pressed", String(checked));
      }

      if (control.icon && command.iconFor) {
        const icon = this.commands.icon(control.id);
        if (icon) {
          control.icon.replaceChildren(iconSvg(icon.body, icon.viewBox, control.iconSize));
        }
      }
    }

    for (const dropdown of this.dropdowns) {
      dropdown.labelEl.textContent = this.dropdownLabel(dropdown);
    }
  }

  private dropdownLabel(dropdown: DropdownControl): string {
    const checked = dropdown.commands.filter((command) => this.commands.isChecked(command.id));
    if (checked.length === 1 && checked[0].kind === "radio") {
      return `${dropdown.group}: ${checked[0].label}`;
    }
    return dropdown.group;
  }

  // --- Menus ---

  private toggleRecentMenu(): void {
    if (this.openMenuTrigger === this.recentTrigger) {
      this.closeMenu();
      return;
    }
    this.openRecentMenuFor(this.recentTrigger);
  }

  private openRecentMenuFor(trigger: HTMLElement): void {
    this.closeMenu();
    const menu = document.createElement("div");
    menu.className = "ribbon-menu ribbon-menu-fixed";
    menu.setAttribute("role", "menu");

    for (const path of this.recentProjects) {
      const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
      const item = document.createElement("button");
      item.type = "button";
      item.className = "ribbon-menu-item";
      item.setAttribute("role", "menuitem");
      item.title = path;
      item.textContent = name;
      item.classList.toggle("active", path === this.currentProject);
      item.addEventListener("click", () => {
        this.closeMenu();
        this.onSelectRecentProject(path);
      });
      menu.appendChild(item);
    }

    if (this.recentProjects.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ribbon-menu-empty";
      empty.textContent = "No recent projects yet";
      menu.appendChild(empty);
    }

    menu.appendChild(this.menuSeparator());
    if (this.currentProject) {
      menu.appendChild(this.menuCommand(this.commands.require("file.closeWorkspace")));
    }
    menu.appendChild(this.menuCommand(this.commands.require("file.openFolder")));

    this.showMenu(trigger, menu);
  }

  private openDropdownMenu(trigger: HTMLElement, commands: CommandDefinition[]): void {
    this.closeMenu();
    const menu = document.createElement("div");
    menu.className = "ribbon-menu ribbon-menu-fixed";
    menu.setAttribute("role", "menu");
    for (const command of commands) {
      menu.appendChild(this.menuCommand(command));
    }
    this.showMenu(trigger, menu);
  }

  private menuCommand(command: CommandDefinition): HTMLButtonElement {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "ribbon-menu-item";
    item.setAttribute("role", "menuitem");
    item.classList.toggle("active", this.commands.isChecked(command.id));
    item.disabled = !this.commands.isEnabled(command.id);
    item.title = item.disabled
      ? this.commands.disabledTooltip(command.id)
      : this.commands.tooltip(command.id);

    const icon = this.commands.icon(command.id);
    if (icon) {
      const host = document.createElement("span");
      host.className = "ribbon-menu-icon";
      host.appendChild(iconSvg(icon.body, icon.viewBox, 14));
      item.appendChild(host);
    }

    const label = document.createElement("span");
    label.className = "ribbon-menu-label";
    label.textContent = command.label;
    item.appendChild(label);

    if (command.shortcut) {
      const kbd = document.createElement("kbd");
      kbd.textContent = command.shortcut;
      item.appendChild(kbd);
    }

    item.addEventListener("click", () => {
      this.closeMenu();
      this.commands.execute(command.id);
    });
    return item;
  }

  private menuSeparator(): HTMLElement {
    const sep = document.createElement("div");
    sep.className = "ribbon-menu-separator";
    sep.setAttribute("role", "separator");
    return sep;
  }

  private showMenu(trigger: HTMLElement, menu: HTMLElement): void {
    document.body.appendChild(menu);
    const rect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const left = Math.min(rect.left, window.innerWidth - menuRect.width - 8);
    const top =
      rect.bottom + menuRect.height + 8 > window.innerHeight
        ? Math.max(8, rect.top - menuRect.height - 4)
        : rect.bottom + 4;
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top = `${top}px`;

    this.openMenuEl = menu;
    this.openMenuTrigger = trigger;
    trigger.setAttribute("aria-expanded", "true");

    document.addEventListener("mousedown", this.handleOutsideClick, true);
    document.addEventListener("keydown", this.handleMenuKey, true);
    window.addEventListener("resize", this.closeMenu);
    window.addEventListener("scroll", this.closeMenu, true);
  }

  private closeMenu = (): void => {
    if (this.openMenuEl) {
      this.openMenuEl.remove();
      this.openMenuEl = null;
    }
    if (this.openMenuTrigger) {
      this.openMenuTrigger.setAttribute("aria-expanded", "false");
      this.openMenuTrigger = null;
    }
    document.removeEventListener("mousedown", this.handleOutsideClick, true);
    document.removeEventListener("keydown", this.handleMenuKey, true);
    window.removeEventListener("resize", this.closeMenu);
    window.removeEventListener("scroll", this.closeMenu, true);
  };

  private handleOutsideClick = (event: MouseEvent): void => {
    const target = event.target as Node | null;
    if (!target) {
      return;
    }
    if (this.openMenuEl?.contains(target) || this.openMenuTrigger?.contains(target)) {
      return;
    }
    this.closeMenu();
  };

  private handleMenuKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      this.closeMenu();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    const items = Array.from(
      this.openMenuEl?.querySelectorAll<HTMLButtonElement>(".ribbon-menu-item:not(:disabled)") ?? [],
    );
    if (items.length === 0) {
      return;
    }
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const next = index === -1 ? 0 : (index + delta + items.length) % items.length;
    items[next].focus();
  };

  // --- Tab keyboard navigation ---

  private handleTabKey(event: KeyboardEvent, tab: CommandTab): void {
    const index = COMMAND_TABS.findIndex((entry) => entry.id === tab);
    let nextIndex = index;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % COMMAND_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + COMMAND_TABS.length) % COMMAND_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = COMMAND_TABS.length - 1;
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (this.collapsed) {
        this.setCollapsed(false, true);
      }
      const firstBtn = this.panels
        .get(tab)
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      firstBtn?.focus();
      return;
    } else {
      return;
    }
    event.preventDefault();
    const next = COMMAND_TABS[nextIndex].id;
    this.setActiveTab(next);
    this.tabButtons.get(next)?.focus();
  }

  /** Focuses the active tab, used by the F6-style cycle. */
  focusActiveTab(): void {
    this.tabButtons.get(this.activeTab)?.focus();
  }

  /** Focuses the ribbon command search input (`Ctrl+Shift+P`) and opens results. */
  focusCommandSearch(): void {
    this.cmdSearchInput.focus();
    this.cmdSearchInput.select();
    this.openCommandSearchResults();
  }

  private openCommandSearchResults(): void {
    this.closeCommandSearch();
    this.closeMenu();
    const hits = searchCommands(this.commands, this.cmdSearchInput.value, 80);
    this.cmdSearchHits = hits;
    if (this.cmdSearchSelected >= hits.length) {
      this.cmdSearchSelected = 0;
    }

    const menu = document.createElement("div");
    menu.className = "ribbon-menu ribbon-cmd-results";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Matching commands");

    if (hits.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ribbon-menu-empty";
      empty.textContent = "No matching commands.";
      menu.appendChild(empty);
    } else {
      hits.forEach((hit, index) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "ribbon-menu-item ribbon-cmd-result";
        item.setAttribute("role", "option");
        item.classList.toggle("active", index === this.cmdSearchSelected);
        item.disabled = !hit.enabled;
        item.title = hit.enabled
          ? this.commands.tooltip(hit.command.id)
          : (hit.reason ?? this.commands.disabledTooltip(hit.command.id));

        const icon = this.commands.icon(hit.command.id);
        if (icon) {
          const host = document.createElement("span");
          host.className = "ribbon-menu-icon";
          host.appendChild(iconSvg(icon.body, icon.viewBox, 14));
          item.appendChild(host);
        }

        const label = document.createElement("span");
        label.className = "ribbon-menu-label";
        label.textContent = hit.checked ? `✓ ${hit.command.label}` : hit.command.label;
        item.appendChild(label);

        const tabPill = document.createElement("span");
        tabPill.className = "ribbon-cmd-tab-pill";
        tabPill.textContent = hit.tabLabel;
        item.appendChild(tabPill);

        if (hit.shortcut) {
          const kbd = document.createElement("kbd");
          kbd.textContent = hit.shortcut;
          item.appendChild(kbd);
        }

        item.addEventListener("mousedown", (event) => {
          // Keep input focus until click runs so closeCommandSearch doesn't swallow the click.
          event.preventDefault();
        });
        item.addEventListener("click", () => {
          this.runSearchHit(hit);
        });
        menu.appendChild(item);
      });
    }

    document.body.appendChild(menu);
    const rect = this.cmdSearchWrap.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${rect.bottom + 4}px`;

    this.cmdResultsEl = menu;
    this.cmdSearchInput.setAttribute("aria-expanded", "true");
    document.addEventListener("mousedown", this.handleCommandOutsideClick, true);
    window.addEventListener("resize", this.closeCommandSearch);
  }

  private runSearchHit(hit: CommandSearchHit): void {
    if (!hit.enabled) {
      return;
    }
    this.closeCommandSearch();
    this.cmdSearchInput.value = "";
    this.commands.execute(hit.command.id);
  }

  private closeCommandSearch = (): void => {
    if (this.cmdResultsEl) {
      this.cmdResultsEl.remove();
      this.cmdResultsEl = null;
    }
    this.cmdSearchInput.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", this.handleCommandOutsideClick, true);
    window.removeEventListener("resize", this.closeCommandSearch);
  };

  private handleCommandOutsideClick = (event: MouseEvent): void => {
    const target = event.target as Node | null;
    if (!target) {
      return;
    }
    if (this.cmdResultsEl?.contains(target) || this.cmdSearchWrap.contains(target)) {
      return;
    }
    this.closeCommandSearch();
  };

  private handleCommandSearchKey(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      this.closeCommandSearch();
      this.cmdSearchInput.value = "";
      this.onExitFocus?.();
      return;
    }
    if (this.cmdSearchHits.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      this.cmdSearchSelected = (this.cmdSearchSelected + 1) % this.cmdSearchHits.length;
      this.updateCommandSearchSelection();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      this.cmdSearchSelected =
        (this.cmdSearchSelected - 1 + this.cmdSearchHits.length) % this.cmdSearchHits.length;
      this.updateCommandSearchSelection();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen =
        this.cmdSearchHits[this.cmdSearchSelected] ??
        this.cmdSearchHits.find((hit) => hit.enabled);
      if (chosen) {
        this.runSearchHit(chosen);
      }
    }
  }

  private updateCommandSearchSelection(): void {
    if (!this.cmdResultsEl) {
      return;
    }
    const items = Array.from(this.cmdResultsEl.querySelectorAll<HTMLElement>(".ribbon-cmd-result"));
    items.forEach((item, index) => {
      const selected = index === this.cmdSearchSelected;
      item.classList.toggle("active", selected);
      if (selected && typeof item.scrollIntoView === "function") {
        item.scrollIntoView({ block: "nearest" });
      }
    });
  }
}
