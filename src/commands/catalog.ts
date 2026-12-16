import type { LayoutPreset, LintRuleConfig, ThemeId, ViewMode } from "../types";
import { THEME_OPTIONS } from "../themes/themeManager.ts";
import type { BlockAlignment } from "../utils/alignment";
import {
  disabled,
  enabled,
  formatKeys,
  type CommandDefinition,
  type CommandIcon,
  type CommandState,
  type KeyBinding,
  type RibbonPlacement,
} from "./registry.ts";

export type CalloutKind =
  | "NOTE"
  | "TIP"
  | "IMPORTANT"
  | "WARNING"
  | "CAUTION"
  | "INFO"
  | "DEFINITION"
  | "THEOREM"
  | "PROOF"
  | "EXAMPLE"
  | "QUESTION"
  | "SOLUTION";

export const CALLOUT_KINDS: CalloutKind[] = [
  "NOTE",
  "TIP",
  "IMPORTANT",
  "WARNING",
  "CAUTION",
  "INFO",
  "DEFINITION",
  "THEOREM",
  "PROOF",
  "EXAMPLE",
  "QUESTION",
  "SOLUTION",
];

/**
 * Handler surface supplied by the app shell. Keeping the commands free of DOM
 * and app state makes the catalog pure and unit-testable.
 */
export interface CommandHandlers {
  newFile: () => void;
  newFromTemplate: () => void;
  openFile: () => void;
  openFolder: () => void;
  save: () => void;
  saveAs: () => void;
  closeWorkspace: () => void;
  openExport: () => void;
  openPrintPreview: () => void;
  toggleSidebar: () => void;
  toggleOutline: () => void;
  openQuickSwitcher: () => void;
  openDashboard: () => void;
  revealWorkspace: () => void;
  collapseAllFiles: () => void;
  focusFileFilter: () => void;
  validateWorkspace: () => void;
  toggleValidationPanel: () => void;
  setLintRule: (rule: keyof LintRuleConfig, value: boolean) => void;
  undo: () => void;
  redo: () => void;
  bold: () => void;
  italic: () => void;
  strikethrough: () => void;
  inlineCode: () => void;
  heading: (level: 1 | 2 | 3) => void;
  bulletList: () => void;
  orderedList: () => void;
  taskList: () => void;
  quote: () => void;
  align: (value: BlockAlignment | "none") => void;
  alignFigure: () => void;
  find: () => void;
  insertTable: () => void;
  editTable: () => void;
  insertLink: () => void;
  insertImage: () => void;
  insertCodeBlock: () => void;
  insertMath: () => void;
  insertMermaid: () => void;
  insertHorizontalRule: () => void;
  insertCallout: (kind: CalloutKind) => void;
  insertQuiz: () => void;
  setViewMode: (mode: ViewMode) => void;
  cycleViewMode: () => void;
  toggleSplitOrientation: () => void;
  setTheme: (theme: ThemeId) => void;
  setLayoutPreset: (preset: LayoutPreset) => void;
  openStylesheetSettings: () => void;
  openSample: () => void;
  openShortcuts: () => void;
  openWhatsNew: () => void;
  openAbout: () => void;
  reportIssue: () => void;
  openSettings: () => void;
  focusCommandSearch: () => void;
  toggleAutosave: () => void;
  closeTab: () => void;
  nextTab: () => void;
  previousTab: () => void;
}

const icon20 = (body: string): CommandIcon => ({ viewBox: "0 0 20 20", body });
const icon18 = (body: string): CommandIcon => ({ viewBox: "0 0 18 18", body });

export const COMMAND_ICONS = {
  sidebar: icon20('<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M8 4v12"/>'),
  outline: icon20('<path d="M4 5h12M4 10h9M4 15h11"/>'),
  newFile: icon20('<path d="M6 3h5l4 4v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M11 3v4h4"/><path d="M10 10v4M8 12h4"/>'),
  newTemplate: icon20('<rect x="4" y="4" width="12" height="12" rx="2"/><path d="M4 8.5h12M8.5 8.5V16"/>'),
  openFile: icon20('<path d="M5 4h5l4 4v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M10 4v4h4"/>'),
  openFolder: icon20('<path d="M3 6a1.5 1.5 0 0 1 1.5-1.5H8l1.6 1.8h5.9A1.5 1.5 0 0 1 17 7.8v6.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5V6z"/>'),
  save: icon20('<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3h7.4L16 6.1V15.5A1.5 1.5 0 0 1 14.5 17h-9A1.5 1.5 0 0 1 4 15.5v-11z"/><path d="M7 3v4h5V3"/><rect x="7" y="11" width="6" height="6"/>'),
  saveAs: icon20('<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3h5.4L14 6.1V10"/><path d="M7 3v4h4V3"/><path d="M4 10v5.5A1.5 1.5 0 0 0 5.5 17h5"/><path d="M13 16l4-4 1.5 1.5-4 4H13v-1.5z"/>'),
  closeWorkspace: icon20('<path d="M3 6a1.5 1.5 0 0 1 1.5-1.5H8l1.6 1.8h5.9A1.5 1.5 0 0 1 17 7.8v6.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5V6z"/><path d="m8 10 4 4M12 10l-4 4"/>'),
  exportDoc: icon20('<path d="M10 13V4M6.5 7.5 10 4l3.5 3.5"/><path d="M4 13v2.5A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5V13"/>'),
  print: icon20('<path d="M6 7V3h8v4"/><rect x="4" y="7" width="12" height="6" rx="1.5"/><path d="M6 11h8v6H6z"/>'),
  about: icon20('<circle cx="10" cy="10" r="7"/><path d="M10 9v4M10 6.5h.01"/>'),
  settings: icon20('<circle cx="10" cy="10" r="2.7"/><path d="M10 3v2M10 15v2M3 10h2M15 10h2M5.1 5.1l1.4 1.4M13.5 13.5l1.4 1.4M14.9 5.1l-1.4 1.4M6.5 13.5l-1.4 1.4"/>'),
  splitVert: icon20('<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M10 4v12"/>'),
  splitHoriz: icon20('<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3 10h14"/>'),
  sample: icon20('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H10v13H6.5A2.5 2.5 0 0 0 4 18V5.5z"/><path d="M16 5.5A2.5 2.5 0 0 0 13.5 3H10v13h3.5A2.5 2.5 0 0 1 16 18V5.5z"/>'),
  search: icon20('<circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5 16.5 16.5"/>'),
  dashboard: icon20('<rect x="3" y="3.5" width="6" height="6" rx="1.5"/><rect x="11" y="3.5" width="6" height="6" rx="1.5"/><rect x="3" y="11.5" width="6" height="5" rx="1.5"/><rect x="11" y="11.5" width="6" height="5" rx="1.5"/>'),
  reveal: icon20('<path d="M3 6a1.5 1.5 0 0 1 1.5-1.5H8l1.6 1.8h5.9A1.5 1.5 0 0 1 17 7.8v6.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5V6z"/><path d="M9 12.5 12.5 9M12.5 9H9.8M12.5 9v2.7"/>'),
  collapseAll: icon20('<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M7 8h6M10 14V10M8 12l2-2 2 2"/>'),
  filter: icon20('<path d="M4 5h12l-4.5 5.5V15l-3 1.5v-6L4 5z"/>'),
  undo: icon20('<path d="M8 6H4v4"/><path d="M4 10a6 6 0 1 0 2.4-4.8"/>'),
  redo: icon20('<path d="M12 6h4v4"/><path d="M16 10a6 6 0 1 1-2.4-4.8"/>'),
  bold: icon18('<path d="M5.5 3.5h4.2a3 3 0 0 1 0 6H5.5z"/><path d="M5.5 9.5h4.8a3 3 0 0 1 0 6H5.5z"/>'),
  strikethrough: icon18('<path d="M3.5 9h11"/><path d="M12.4 6.1A3.4 3.4 0 0 0 9.4 4.4c-2 0-3.3 1-3.3 2.5 0 1 .8 1.8 2.2 2.2"/><path d="M6 11.8a3.5 3.5 0 0 0 3.3 2.2c2.1 0 3.6-1 3.6-2.6"/>'),
  italic: icon18('<path d="M8 3.5h5M5 14.5h5M10.5 3.5 7.5 14.5"/>'),
  inlineCode: icon18('<path d="M6.5 5 3 9l3.5 4M11.5 5 15 9l-3.5 4"/>'),
  bulletList: icon18('<circle cx="4" cy="5" r="1"/><path d="M7.5 5h7.5"/><circle cx="4" cy="9" r="1"/><path d="M7.5 9h7.5"/><circle cx="4" cy="13" r="1"/><path d="M7.5 13h7.5"/>'),
  orderedList: icon18('<path d="M3.5 4.5h1v3M7.5 5h7.5M3.5 9h1.5l-1.5 2h1.5M7.5 9h7.5M3.5 13h1.5v2h-1.5M7.5 13h7.5"/>'),
  taskList: icon18('<rect x="3" y="3.5" width="4" height="4" rx="1"/><path d="m4 5.5.8.8 1.5-1.5M9 5.5h6M3 10.5h4v4H3zM9 12.5h6"/>'),
  quote: icon18('<path d="M4 5v8M8 6h7M8 9.5h5.5M8 13h6.5"/>'),
  align: icon18('<path d="M3 4.5h12M5.5 8h7M3 11.5h12M5.5 15h7"/>'),
  codeBlock: icon18('<rect x="2.5" y="3.5" width="13" height="11" rx="2"/><path d="m6.5 7-2 2 2 2M11.5 7l2 2-2 2"/>'),
  table: icon18('<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><path d="M2.5 7.5h13M2.5 11h13M7 3.5v11M11.5 3.5v11"/>'),
  editTable: icon18('<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><path d="M2.5 7.5h13M2.5 11h13M7 3.5v11M11.5 3.5v11"/><path d="m8.5 9.5-1 1.2 1 1.2M12 9.5l1 1.2-1 1.2"/>'),
  link: icon18('<path d="M7.5 10.5 10.5 7.5M6.5 12.5l-1.5 1.5a2.5 2.5 0 0 1-3.5-3.5L3 9M11.5 5.5 13 4a2.5 2.5 0 0 1 3.5 3.5L15 9"/>'),
  image: icon18('<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><circle cx="6.2" cy="6.8" r="1.1"/><path d="m3.5 13 3.5-3.5 2.5 2.5 2-2 3 3"/>'),
  math: icon18('<path d="M13.5 4.5H5l4.2 4.5L5 13.5h8.5"/>'),
  find: icon18('<circle cx="7.5" cy="7.5" r="4.5"/><path d="m11 11 4 4"/>'),
  mermaid: icon18('<path d="M3.5 4.5h4v3h-4zM10.5 10.5h4v3h-4z"/><path d="M7.5 6h1.5a2 2 0 0 1 2 2v2.5"/>'),
  horizontalRule: icon18('<path d="M3 9h12"/>'),
  quiz: icon18('<rect x="2.5" y="3" width="13" height="12" rx="2"/><path d="M6 7h3M6 10h6M6 13h4"/><circle cx="12.5" cy="7" r="1.2"/>'),
  callout: icon18('<path d="M3 4.5h12v8H8.5L5.5 15v-2.5H3z"/><path d="M6 7.5h6M6 10h4"/>'),
  stylesheet: icon18('<path d="M3 4.5h12M3 13.5h12M5 7.5v3M13 7.5v3"/><circle cx="5" cy="9" r="1"/><circle cx="13" cy="9" r="1"/>'),
  keyboard: icon18('<rect x="2" y="4.5" width="14" height="9" rx="2"/><path d="M4.5 7h1M7.5 7h1M10.5 7h1M13.5 7h1M5 10h1M8 10h1M11 10h1M7 12h4"/>'),
  whatsNew: icon18('<path d="M9 3v3M9 14v1M3 9h2M13 9h2M5 5l1.4 1.4M11.6 11.6 13 13M13 5l-1.4 1.4M6.4 11.6 5 13"/><circle cx="9" cy="9" r="3"/>'),
  issue: icon18('<circle cx="9" cy="9" r="6.5"/><path d="M9 5.5v4M9 12h.01"/>'),
  help: icon18('<circle cx="9" cy="9" r="6.5"/><path d="M7.2 7.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4M9 13h.01"/>'),
  shortcuts: icon20('<rect x="2.5" y="5" width="15" height="10" rx="2"/><path d="M5 8h1M8 8h1M11 8h1M14 8h1M6 11h1M9 11h1M12 11h1M8 13.5h4"/>'),
  lint: icon20('<path d="M5 10.5 8 13.5 15 6.5"/><circle cx="10" cy="10" r="7.5"/>'),
  validation: icon20('<path d="M4 5.5h5l1.5 1.5H16v9H4z"/><path d="m7.5 11 1.8 1.8 3.5-3.6"/>'),
  autosave: icon20('<path d="M4 10a6 6 0 0 1 10.2-4.2L16 7.5"/><path d="M16 4v3.5h-3.5"/><path d="M16 10a6 6 0 0 1-10.2 4.2L4 12.5"/><path d="M4 16v-3.5h3.5"/>'),
} satisfies Record<string, CommandIcon>;

/** Builds the matching chord and its display string from one place. */
function chord(
  key: string,
  options: { shift?: boolean; alt?: boolean } = {},
): { keys: KeyBinding; shortcut: string } {
  const keys: KeyBinding = {
    key,
    ctrl: true,
    shift: options.shift ?? false,
    alt: options.alt ?? false,
  };
  return { keys, shortcut: formatKeys(keys) };
}

/** Display-only shortcut text for chords owned by CodeMirror. */
function displayOnly(shortcut: string): { shortcut: string } {
  return { shortcut };
}

export function themeCommandId(theme: ThemeId): string {
  return `theme.${theme}`;
}

export function layoutCommandId(preset: LayoutPreset): string {
  return `layout.${preset}`;
}

export function viewModeCommandId(mode: ViewMode): string {
  return `view.${mode}`;
}

export function calloutCommandId(kind: CalloutKind): string {
  return `insert.callout.${kind.toLowerCase()}`;
}

const LINT_RULE_LABELS: Record<keyof LintRuleConfig, string> = {
  h1InBody: "H1 inside body",
  skippedHeadingLevels: "Skipped heading levels",
  missingDescription: "Missing description",
  orphanSolution: "Solution without question",
};

const needsDocument = (state: CommandState) =>
  state.hasDocument ? enabled() : disabled("Open a document first.");

const needsWorkspace = (state: CommandState) =>
  state.hasWorkspace ? enabled() : disabled("Open a workspace folder first.");

/**
 * Presentation-only metadata for the ribbon. Kept separate from the command
 * definitions so behaviour stays readable, and so a future customisation layer
 * can override one map instead of every command.
 */
export const RIBBON_PLACEMENT: Record<string, RibbonPlacement> = {
  "file.new": { size: "large" },
  "file.newTemplate": { size: "small", short: "Template" },
  "file.open": { size: "large" },
  "file.openFolder": { size: "small", short: "Folder" },
  "file.save": { size: "large" },
  "file.saveAs": { size: "small", short: "Save As" },
  "file.closeWorkspace": { size: "small" },
  "file.export": { size: "large" },
  "file.printPreview": { size: "small", short: "Print" },
  "home.undo": { size: "small" },
  "home.redo": { size: "small" },
  "home.bold": { size: "small" },
  "home.italic": { size: "small" },
  "home.strikethrough": { size: "small", short: "Strike" },
  "home.inlineCode": { size: "small", short: "Code" },
  "home.heading1": { size: "small", short: "H1" },
  "home.heading2": { size: "small", short: "H2" },
  "home.heading3": { size: "small", short: "H3" },
  "home.bulletList": { size: "small", short: "Bullets" },
  "home.orderedList": { size: "small", short: "Numbers" },
  "home.taskList": { size: "small", short: "Tasks" },
  "home.quote": { size: "small", short: "Quote" },
  "home.align.left": { dropdown: true },
  "home.align.figure": { dropdown: true },
  "home.align.clear": { dropdown: true },
  "home.find": { size: "small" },
  "insert.table": { size: "large" },
  "insert.editTable": { size: "small", short: "Edit table" },
  "insert.link": { size: "large" },
  "insert.image": { size: "large" },
  "insert.codeBlock": { size: "large", short: "Code" },
  "insert.math": { size: "large" },
  "insert.mermaid": { size: "small", short: "Mermaid" },
  "insert.hr": { size: "small", short: "Rule" },
  "insert.quiz": { size: "small", short: "Quiz" },
  "workspace.sidebar": { size: "large", short: "Files" },
  "workspace.outline": { size: "large", short: "Outline" },
  "workspace.quickSwitcher": { size: "small", short: "Search" },
  "workspace.dashboard": { size: "small", short: "Dashboard" },
  "workspace.reveal": { size: "small", short: "Reveal" },
  "workspace.collapseAll": { size: "small", short: "Collapse" },
  "workspace.fileFilter": { size: "small", short: "Filter" },
  "workspace.close": { size: "small", short: "Close" },
  "review.validate": { size: "large" },
  "review.validationPanel": { size: "small", short: "Panel" },
  "review.printPreview": { size: "small", short: "Print" },
  "view.code": { segmented: true },
  "view.split": { segmented: true },
  "view.preview": { segmented: true },
  "view.cycleModes": { size: "small", short: "Cycle" },
  "view.splitOrientation": { size: "small", short: "Split axis" },
  "view.stylesheets": { size: "small", short: "CSS" },
  "help.sample": { size: "large" },
  "help.shortcuts": { size: "large", short: "Shortcuts" },
  "help.whatsNew": { size: "small" },
  "help.about": { size: "small" },
  "help.reportIssue": { size: "small", short: "Report" },
  "app.settings": { size: "small", hiddenInTab: true },
  "app.commandSearch": { size: "small", hiddenInTab: true },
  "app.autosave": { size: "small", hiddenInTab: true },
  "tab.close": { size: "small", hiddenInTab: true },
  "tab.next": { size: "small", short: "Next tab", hiddenInTab: true },
  "tab.previous": { size: "small", short: "Previous tab", hiddenInTab: true },
};

/** Themes, layouts, alignments, callouts and lint rules collapse into dropdowns. */
const DROPDOWN_GROUPS = new Set(["Theme", "Layout", "Alignment", "Callouts", "Lint Rules"]);

function applyRibbonPlacement(commands: CommandDefinition[]): CommandDefinition[] {
  return commands.map((command) => {
    const placement = RIBBON_PLACEMENT[command.id];
    const dropdown = DROPDOWN_GROUPS.has(command.group);
    if (!placement && !dropdown) {
      return command;
    }
    return { ...command, placement: { ...placement, ...(dropdown ? { dropdown } : {}) } };
  });
}

/**
 * The single catalog of commands the app can run. The ribbon, the command
 * search, the keyboard router and the menus all read from this list.
 */
export function createAppCommands(handlers: CommandHandlers): CommandDefinition[] {
  const commands: CommandDefinition[] = [
    // --- File ---
    {
      id: "file.new",
      label: "New",
      title: "New File",
      tab: "file",
      group: "Create",
      icon: COMMAND_ICONS.newFile,
      ...chord("n"),
      run: handlers.newFile,
    },
    {
      id: "file.newTemplate",
      label: "New from Template",
      title: "New from Template…",
      tab: "file",
      group: "Create",
      icon: COMMAND_ICONS.newTemplate,
      ...chord("n", { shift: true }),
      run: handlers.newFromTemplate,
    },
    {
      id: "file.open",
      label: "Open File",
      title: "Open File…",
      tab: "file",
      group: "Open",
      icon: COMMAND_ICONS.openFile,
      ...chord("o"),
      run: handlers.openFile,
    },
    {
      id: "file.openFolder",
      label: "Open Folder",
      title: "Open Folder…",
      tab: "file",
      group: "Open",
      icon: COMMAND_ICONS.openFolder,
      ...chord("o", { shift: true }),
      run: handlers.openFolder,
    },
    {
      id: "file.save",
      label: "Save",
      tab: "file",
      group: "Save",
      icon: COMMAND_ICONS.save,
      ...chord("s"),
      enabledWhen: (state) => {
        if (!state.hasDocument) {
          return disabled("No document open.");
        }
        if (state.isDirty || state.documentPath === null) {
          return enabled();
        }
        return disabled("No unsaved changes.");
      },
      run: handlers.save,
    },
    {
      id: "file.saveAs",
      label: "Save As",
      title: "Save As…",
      tab: "file",
      group: "Save",
      icon: COMMAND_ICONS.saveAs,
      ...chord("s", { shift: true }),
      enabledWhen: needsDocument,
      run: handlers.saveAs,
    },
    {
      id: "file.closeWorkspace",
      label: "Close Workspace",
      tab: "file",
      group: "Workspace",
      icon: COMMAND_ICONS.closeWorkspace,
      enabledWhen: needsWorkspace,
      run: handlers.closeWorkspace,
    },
    {
      id: "file.export",
      label: "Export Studio",
      title: "Export, Batch, Merge & Split",
      tab: "file",
      group: "Export",
      icon: COMMAND_ICONS.exportDoc,
      ...chord("e"),
      run: handlers.openExport,
    },
    {
      id: "file.printPreview",
      label: "Print Preview",
      title: "Print Preview (equations & project print CSS)",
      tab: "file",
      group: "Export",
      icon: COMMAND_ICONS.print,
      run: handlers.openPrintPreview,
    },

    // --- Home: history ---
    {
      id: "home.undo",
      label: "Undo",
      tab: "home",
      group: "History",
      icon: COMMAND_ICONS.undo,
      ...displayOnly("Ctrl+Z"),
      enabledWhen: needsDocument,
      run: handlers.undo,
    },
    {
      id: "home.redo",
      label: "Redo",
      tab: "home",
      group: "History",
      icon: COMMAND_ICONS.redo,
      ...displayOnly("Ctrl+Y"),
      enabledWhen: needsDocument,
      run: handlers.redo,
    },

    // --- Home: text formatting ---
    {
      id: "home.bold",
      label: "Bold",
      tab: "home",
      group: "Text",
      icon: COMMAND_ICONS.bold,
      ...displayOnly("Ctrl+B"),
      enabledWhen: needsDocument,
      run: handlers.bold,
    },
    {
      id: "home.italic",
      label: "Italic",
      tab: "home",
      group: "Text",
      icon: COMMAND_ICONS.italic,
      ...displayOnly("Ctrl+I"),
      enabledWhen: needsDocument,
      run: handlers.italic,
    },
    {
      id: "home.strikethrough",
      label: "Strikethrough",
      tab: "home",
      group: "Text",
      icon: COMMAND_ICONS.strikethrough,
      enabledWhen: needsDocument,
      run: handlers.strikethrough,
    },
    {
      id: "home.inlineCode",
      label: "Inline Code",
      title: "Inline code",
      tab: "home",
      group: "Text",
      icon: COMMAND_ICONS.inlineCode,
      enabledWhen: needsDocument,
      run: handlers.inlineCode,
    },

    // --- Home: headings ---
    ...[1, 2, 3].map(
      (level): CommandDefinition => ({
        id: `home.heading${level}`,
        label: `Heading ${level}`,
        tab: "home",
        group: "Headings",
        enabledWhen: needsDocument,
        run: () => handlers.heading(level as 1 | 2 | 3),
      }),
    ),

    // --- Home: paragraph ---
    {
      id: "home.bulletList",
      label: "Bullet List",
      title: "Bullet list",
      tab: "home",
      group: "Paragraph",
      icon: COMMAND_ICONS.bulletList,
      enabledWhen: needsDocument,
      run: handlers.bulletList,
    },
    {
      id: "home.orderedList",
      label: "Numbered List",
      title: "Numbered list",
      tab: "home",
      group: "Paragraph",
      icon: COMMAND_ICONS.orderedList,
      enabledWhen: needsDocument,
      run: handlers.orderedList,
    },
    {
      id: "home.taskList",
      label: "Task List",
      title: "Task list",
      tab: "home",
      group: "Paragraph",
      icon: COMMAND_ICONS.taskList,
      enabledWhen: needsDocument,
      run: handlers.taskList,
    },
    {
      id: "home.quote",
      label: "Blockquote",
      tab: "home",
      group: "Paragraph",
      icon: COMMAND_ICONS.quote,
      enabledWhen: needsDocument,
      run: handlers.quote,
    },

    // --- Home: alignment ---
    ...[
      ["left", "Align Left"],
      ["center", "Align Center"],
      ["right", "Align Right"],
      ["justify", "Justify"],
    ].map(
      ([value, label]): CommandDefinition => ({
        id: `home.align.${value}`,
        label,
        tab: "home",
        group: "Alignment",
        enabledWhen: needsDocument,
        run: () => handlers.align(value as BlockAlignment),
      }),
    ),
    {
      id: "home.align.figure",
      label: "Centered Image + Caption",
      tab: "home",
      group: "Alignment",
      enabledWhen: needsDocument,
      run: handlers.alignFigure,
    },
    {
      id: "home.align.clear",
      label: "Clear Alignment",
      tab: "home",
      group: "Alignment",
      enabledWhen: needsDocument,
      run: () => handlers.align("none"),
    },

    // --- Home: editing ---
    {
      id: "home.find",
      label: "Find",
      title: "Find & Replace",
      tab: "home",
      group: "Editing",
      icon: COMMAND_ICONS.find,
      ...displayOnly("Ctrl+F / Ctrl+H"),
      enabledWhen: needsDocument,
      run: handlers.find,
    },

    // --- Insert: blocks ---
    {
      id: "insert.table",
      label: "Table",
      title: "Insert GFM table",
      tab: "insert",
      group: "Blocks",
      icon: COMMAND_ICONS.table,
      ...chord("t", { shift: true }),
      enabledWhen: needsDocument,
      run: handlers.insertTable,
    },
    {
      id: "insert.editTable",
      label: "Edit Table",
      title: "Edit the table at the cursor",
      tab: "insert",
      group: "Blocks",
      icon: COMMAND_ICONS.editTable,
      enabledWhen: needsDocument,
      run: handlers.editTable,
    },
    {
      id: "insert.link",
      label: "Link",
      title: "Insert link",
      tab: "insert",
      group: "Blocks",
      icon: COMMAND_ICONS.link,
      ...chord("k"),
      enabledWhen: needsDocument,
      run: handlers.insertLink,
    },
    {
      id: "insert.image",
      label: "Image",
      title: "Insert image",
      tab: "insert",
      group: "Blocks",
      icon: COMMAND_ICONS.image,
      enabledWhen: needsDocument,
      run: handlers.insertImage,
    },
    {
      id: "insert.codeBlock",
      label: "Code Block",
      title: "Fenced code block",
      tab: "insert",
      group: "Blocks",
      icon: COMMAND_ICONS.codeBlock,
      enabledWhen: needsDocument,
      run: handlers.insertCodeBlock,
    },
    {
      id: "insert.math",
      label: "Math",
      title: "Insert LaTeX math ($...$ / $$...$$)",
      tab: "insert",
      group: "Blocks",
      icon: COMMAND_ICONS.math,
      enabledWhen: needsDocument,
      run: handlers.insertMath,
    },
    {
      id: "insert.mermaid",
      label: "Mermaid Diagram",
      tab: "insert",
      group: "Diagrams",
      icon: COMMAND_ICONS.mermaid,
      enabledWhen: needsDocument,
      run: handlers.insertMermaid,
    },
    {
      id: "insert.hr",
      label: "Horizontal Rule",
      tab: "insert",
      group: "Blocks",
      icon: COMMAND_ICONS.horizontalRule,
      enabledWhen: needsDocument,
      run: handlers.insertHorizontalRule,
    },

    // --- Insert: callouts ---
    ...CALLOUT_KINDS.map(
      (kind): CommandDefinition => ({
        id: calloutCommandId(kind),
        label: `${kind.charAt(0)}${kind.slice(1).toLowerCase()} Callout`,
        tab: "insert",
        group: "Callouts",
        icon: COMMAND_ICONS.callout,
        enabledWhen: needsDocument,
        run: () => handlers.insertCallout(kind),
      }),
    ),

    // --- Insert: structured blocks ---
    {
      id: "insert.quiz",
      label: "Quiz Block",
      tab: "insert",
      group: "Structured",
      icon: COMMAND_ICONS.quiz,
      enabledWhen: needsDocument,
      run: handlers.insertQuiz,
    },

    // --- Workspace ---
    {
      id: "workspace.sidebar",
      label: "Project Sidebar",
      title: "Toggle Project Sidebar",
      tab: "workspace",
      group: "Panels",
      icon: COMMAND_ICONS.sidebar,
      ...chord("b"),
      kind: "toggle",
      checked: (state) => state.sidebarVisible,
      run: handlers.toggleSidebar,
    },
    {
      id: "workspace.outline",
      label: "Outline",
      title: "Toggle Table of Contents",
      tab: "workspace",
      group: "Panels",
      icon: COMMAND_ICONS.outline,
      ...chord("l", { shift: true }),
      kind: "toggle",
      checked: (state) => state.tocVisible,
      run: handlers.toggleOutline,
    },
    {
      id: "workspace.quickSwitcher",
      label: "Quick Switcher",
      tab: "workspace",
      group: "Navigation",
      icon: COMMAND_ICONS.search,
      ...chord("p"),
      run: handlers.openQuickSwitcher,
    },
    {
      id: "workspace.dashboard",
      label: "Dashboard",
      title: "Project Dashboard view",
      tab: "workspace",
      group: "Navigation",
      icon: COMMAND_ICONS.dashboard,
      kind: "toggle",
      checked: (state) => state.layoutPreset === "dashboard",
      run: handlers.openDashboard,
    },
    {
      id: "workspace.reveal",
      label: "Reveal in File Manager",
      tab: "workspace",
      group: "Files",
      icon: COMMAND_ICONS.reveal,
      enabledWhen: needsWorkspace,
      run: handlers.revealWorkspace,
    },
    {
      id: "workspace.collapseAll",
      label: "Collapse All",
      tab: "workspace",
      group: "Files",
      icon: COMMAND_ICONS.collapseAll,
      enabledWhen: needsWorkspace,
      run: handlers.collapseAllFiles,
    },
    {
      id: "workspace.fileFilter",
      label: "Filter Files",
      tab: "workspace",
      group: "Files",
      icon: COMMAND_ICONS.filter,
      enabledWhen: needsWorkspace,
      run: handlers.focusFileFilter,
    },
    {
      id: "workspace.close",
      label: "Close Workspace",
      tab: "workspace",
      group: "Files",
      icon: COMMAND_ICONS.closeWorkspace,
      enabledWhen: needsWorkspace,
      run: handlers.closeWorkspace,
    },

    // --- Review ---
    {
      id: "review.validate",
      label: "Validate Workspace",
      tab: "review",
      group: "Validation",
      icon: COMMAND_ICONS.validation,
      enabledWhen: needsWorkspace,
      run: handlers.validateWorkspace,
    },
    {
      id: "review.validationPanel",
      label: "Validation Panel",
      title: "Show or hide workspace validation results",
      tab: "review",
      group: "Validation",
      icon: COMMAND_ICONS.validation,
      enabledWhen: needsWorkspace,
      run: handlers.toggleValidationPanel,
    },
    ...(Object.keys(LINT_RULE_LABELS) as Array<keyof LintRuleConfig>).map(
      (rule): CommandDefinition => ({
        id: `review.lint.${rule}`,
        label: `Lint: ${LINT_RULE_LABELS[rule]}`,
        tab: "review",
        group: "Lint Rules",
        icon: COMMAND_ICONS.lint,
        kind: "toggle",
        checked: (state) => state.lintRules[rule] !== false,
        run: (state) => handlers.setLintRule(rule, state.lintRules[rule] === false),
      }),
    ),
    {
      id: "review.printPreview",
      label: "Print Preview",
      title: "Print Preview (equations & project print CSS)",
      tab: "review",
      group: "Preview",
      icon: COMMAND_ICONS.print,
      run: handlers.openPrintPreview,
    },

    // --- View ---
    {
      id: "view.code",
      label: "Code",
      title: "Code mode",
      tab: "view",
      group: "Modes",
      ...chord("1"),
      kind: "radio",
      checked: (state) => state.viewMode === "code",
      run: () => handlers.setViewMode("code"),
    },
    {
      id: "view.split",
      label: "Split",
      title: "Split mode",
      tab: "view",
      group: "Modes",
      ...chord("2"),
      kind: "radio",
      checked: (state) => state.viewMode === "split",
      run: () => handlers.setViewMode("split"),
    },
    {
      id: "view.preview",
      label: "Preview",
      title: "Preview mode",
      tab: "view",
      group: "Modes",
      ...chord("3"),
      kind: "radio",
      checked: (state) => state.viewMode === "preview",
      run: () => handlers.setViewMode("preview"),
    },
    {
      id: "view.cycleModes",
      label: "Cycle View Mode",
      tab: "view",
      group: "View Options",
      ...chord("\\"),
      run: handlers.cycleViewMode,
    },
    {
      id: "view.splitOrientation",
      label: "Split Orientation",
      title: "Toggle Vertical / Horizontal Split",
      tab: "view",
      group: "View Options",
      icon: COMMAND_ICONS.splitVert,
      iconFor: (state) =>
        state.splitOrientation === "vertical" ? COMMAND_ICONS.splitVert : COMMAND_ICONS.splitHoriz,
      kind: "toggle",
      checked: (state) => state.splitOrientation === "horizontal",
      enabledWhen: (state) =>
        state.viewMode === "split" ? enabled() : disabled("Switch to Split view first."),
      run: handlers.toggleSplitOrientation,
    },
    ...[
      ["developer", "Developer"],
      ["writer", "Writer"],
      ["reader", "Reader"],
      ["dashboard", "Dashboard"],
    ].map(
      ([preset, label]): CommandDefinition => ({
        id: layoutCommandId(preset as LayoutPreset),
        label,
        tab: "view",
        group: "Layout",
        icon: preset === "dashboard" ? COMMAND_ICONS.dashboard : undefined,
        kind: "radio",
        checked: (state) => state.layoutPreset === preset,
        run: () => handlers.setLayoutPreset(preset as LayoutPreset),
      }),
    ),
    ...THEME_OPTIONS.map(
      (theme): CommandDefinition => ({
        id: themeCommandId(theme.id),
        label: theme.label,
        tab: "view",
        group: "Theme",
        kind: "radio",
        checked: (state) => state.theme === theme.id,
        run: () => handlers.setTheme(theme.id),
      }),
    ),
    {
      id: "view.stylesheets",
      label: "Preview & Print CSS",
      title: "Preview and print stylesheets",
      tab: "view",
      group: "Stylesheets",
      icon: COMMAND_ICONS.stylesheet,
      run: handlers.openStylesheetSettings,
    },

    // --- Help ---
    {
      id: "help.sample",
      label: "Open Sample",
      title: "Open bundled sample.md",
      tab: "help",
      group: "Learn",
      icon: COMMAND_ICONS.sample,
      run: handlers.openSample,
    },
    {
      id: "help.shortcuts",
      label: "Keyboard Shortcuts",
      tab: "help",
      group: "Learn",
      icon: COMMAND_ICONS.shortcuts,
      run: handlers.openShortcuts,
    },
    {
      id: "help.whatsNew",
      label: "What's New",
      tab: "help",
      group: "Learn",
      icon: COMMAND_ICONS.whatsNew,
      run: handlers.openWhatsNew,
    },
    {
      id: "help.about",
      label: "About",
      title: "About, Release Notes & Credits",
      tab: "help",
      group: "About",
      icon: COMMAND_ICONS.about,
      run: handlers.openAbout,
    },
    {
      id: "help.reportIssue",
      label: "Report an Issue",
      title: "Report an issue on GitHub",
      tab: "help",
      group: "About",
      icon: COMMAND_ICONS.issue,
      run: handlers.reportIssue,
    },

    // --- App / keyboard-only ---
    {
      id: "app.settings",
      label: "Settings",
      tab: "file",
      group: "Application",
      icon: COMMAND_ICONS.settings,
      ...chord(","),
      run: handlers.openSettings,
    },
    {
      id: "app.commandSearch",
      label: "Search Commands",
      title: "Find and run any command by name",
      tab: "help",
      group: "Learn",
      icon: COMMAND_ICONS.search,
      ...chord("p", { shift: true }),
      run: handlers.focusCommandSearch,
    },
    {
      id: "app.autosave",
      label: "AutoSave",
      title: "Toggle AutoSave",
      tab: "view",
      group: "Application",
      icon: COMMAND_ICONS.autosave,
      kind: "toggle",
      checked: (state) => state.autosave,
      run: handlers.toggleAutosave,
    },
    {
      id: "tab.close",
      label: "Close Tab",
      tab: "file",
      group: "Document",
      ...chord("w"),
      enabledWhen: needsDocument,
      run: handlers.closeTab,
    },
    {
      id: "tab.next",
      label: "Next Tab",
      tab: "view",
      group: "Tabs",
      ...chord("tab"),
      enabledWhen: (state) =>
        state.documentCount > 1 ? enabled() : disabled("Open more than one document."),
      run: handlers.nextTab,
    },
    {
      id: "tab.previous",
      label: "Previous Tab",
      tab: "view",
      group: "Tabs",
      ...chord("tab", { shift: true }),
      enabledWhen: (state) =>
        state.documentCount > 1 ? enabled() : disabled("Open more than one document."),
      run: handlers.previousTab,
    },
  ];

  return applyRibbonPlacement(commands);
}
