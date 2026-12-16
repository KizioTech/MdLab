import type { LayoutPreset, LintRuleConfig, SplitOrientation, ThemeId, ViewMode } from "../types";

export type CommandTab = "file" | "home" | "insert" | "workspace" | "review" | "view" | "help";

export const COMMAND_TABS: ReadonlyArray<{ id: CommandTab; label: string }> = [
  { id: "file", label: "File" },
  { id: "home", label: "Home" },
  { id: "insert", label: "Insert" },
  { id: "workspace", label: "Workspace" },
  { id: "review", label: "Review" },
  { id: "view", label: "View" },
  { id: "help", label: "Help" },
];

/**
 * Everything a command may inspect to decide whether it can run. The app
 * rebuilds this object whenever tabs, workspace, panels or settings change.
 */
export interface CommandState {
  hasDocument: boolean;
  hasWorkspace: boolean;
  isDirty: boolean;
  documentPath: string | null;
  documentCount: number;
  viewMode: ViewMode;
  splitOrientation: SplitOrientation;
  sidebarVisible: boolean;
  tocVisible: boolean;
  autosave: boolean;
  layoutPreset: LayoutPreset;
  theme: ThemeId;
  lintRules: LintRuleConfig;
}

export function createDefaultCommandState(): CommandState {
  return {
    hasDocument: false,
    hasWorkspace: false,
    isDirty: false,
    documentPath: null,
    documentCount: 0,
    viewMode: "split",
    splitOrientation: "vertical",
    sidebarVisible: true,
    tocVisible: true,
    autosave: false,
    layoutPreset: "developer",
    theme: "system",
    lintRules: {
      h1InBody: true,
      skippedHeadingLevels: true,
      missingDescription: true,
      orphanSolution: true,
    },
  };
}

export interface CommandAvailability {
  enabled: boolean;
  /** Shown as a tooltip when the command is disabled. */
  reason?: string;
}

export function enabled(): CommandAvailability {
  return { enabled: true };
}

export function disabled(reason: string): CommandAvailability {
  return { enabled: false, reason };
}

/** Keyboard chord used both for display and for matching keydown events. */
export interface KeyBinding {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export interface CommandIcon {
  viewBox: string;
  body: string;
}

export type CommandKind = "action" | "toggle" | "radio";

/** How a command appears in the ribbon; the default is a small button. */
export interface RibbonPlacement {
  /** Large buttons show the icon above the label, like an Office ribbon. */
  size?: "large" | "small";
  /** Compact label used when the full label is too wide. */
  short?: string;
  /** Render this group as one dropdown; the label follows the checked item. */
  dropdown?: boolean;
  /** Render this group as a segmented control (mutually exclusive radios). */
  segmented?: boolean;
  /** Keep registered for quick access, shortcuts and search without rendering inside a tab panel. */
  hiddenInTab?: boolean;
}

export interface CommandDefinition {
  id: string;
  /** Short name used by the ribbon, menus and command search. */
  label: string;
  /** Longer tooltip text; falls back to the label. */
  title?: string;
  tab: CommandTab;
  /** Group heading inside the tab, e.g. "Create" or "Clipboard". */
  group: string;
  icon?: CommandIcon;
  /** Display form of the shortcut, e.g. "Ctrl+Shift+N". */
  shortcut?: string;
  /** Chord that dispatches the command from the keyboard. */
  keys?: KeyBinding;
  kind?: CommandKind;
  /** Ribbon presentation; see RibbonPlacement. */
  placement?: RibbonPlacement;
  checked?: (state: CommandState) => boolean;
  enabledWhen?: (state: CommandState) => CommandAvailability;
  /** Icon may change with state, e.g. split orientation. */
  iconFor?: (state: CommandState) => CommandIcon;
  run: (state: CommandState) => void | Promise<void>;
}

export type CommandListener = (state: CommandState) => void;

export function formatKeys(binding: KeyBinding): string {
  const parts: string[] = [];
  if (binding.ctrl) {
    parts.push("Ctrl");
  }
  if (binding.alt) {
    parts.push("Alt");
  }
  if (binding.shift) {
    parts.push("Shift");
  }
  parts.push(displayKey(binding.key));
  return parts.join("+");
}

function displayKey(key: string): string {
  if (key.toLowerCase() === "tab") {
    return "Tab";
  }
  if (/^[a-z]$/i.test(key)) {
    return key.toUpperCase();
  }
  return key;
}

/** Ctrl and Cmd are treated as the same modifier, as the app has always done. */
export function matchesKey(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
  binding: KeyBinding,
): boolean {
  if ((event.ctrlKey || event.metaKey) !== (binding.ctrl ?? false)) {
    return false;
  }
  if (event.altKey !== (binding.alt ?? false)) {
    return false;
  }
  if (event.shiftKey !== (binding.shift ?? false)) {
    return false;
  }
  return event.key.toLowerCase() === binding.key.toLowerCase();
}

export class CommandRegistry {
  private readonly commands = new Map<string, CommandDefinition>();
  private readonly listeners = new Set<CommandListener>();
  private state: CommandState;

  constructor(commands: CommandDefinition[], initialState: CommandState = createDefaultCommandState()) {
    for (const command of commands) {
      if (this.commands.has(command.id)) {
        throw new Error(`Duplicate command id: ${command.id}`);
      }
      this.commands.set(command.id, command);
    }
    this.state = initialState;
  }

  get(id: string): CommandDefinition | undefined {
    return this.commands.get(id);
  }

  /** Like get(), but fails loudly so typos in UI code surface immediately. */
  require(id: string): CommandDefinition {
    const command = this.commands.get(id);
    if (!command) {
      throw new Error(`Unknown command id: ${id}`);
    }
    return command;
  }

  all(): CommandDefinition[] {
    return Array.from(this.commands.values());
  }

  inTab(tab: CommandTab): CommandDefinition[] {
    return this.all().filter((command) => command.tab === tab);
  }

  getState(): CommandState {
    return this.state;
  }

  setState(state: CommandState): void {
    this.state = state;
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  subscribe(listener: CommandListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  availability(id: string): CommandAvailability {
    const command = this.require(id);
    return command.enabledWhen ? command.enabledWhen(this.state) : enabled();
  }

  isEnabled(id: string): boolean {
    return this.availability(id).enabled;
  }

  isChecked(id: string): boolean {
    const command = this.require(id);
    return command.checked ? command.checked(this.state) : false;
  }

  icon(id: string): CommandIcon | undefined {
    const command = this.require(id);
    return command.iconFor ? command.iconFor(this.state) : command.icon;
  }

  /** Tooltip text for an available command, e.g. "Save (Ctrl+S)". */
  tooltip(id: string): string {
    const command = this.require(id);
    const base = command.title ?? command.label;
    return command.shortcut ? `${base} (${command.shortcut})` : base;
  }

  /** Tooltip text that explains why a command cannot run. */
  disabledTooltip(id: string): string {
    const availability = this.availability(id);
    return availability.reason ?? `${this.require(id).label} is not available right now.`;
  }

  /** Runs a command when it is enabled. Returns false when it was skipped. */
  execute(id: string): boolean {
    if (!this.isEnabled(id)) {
      return false;
    }
    void this.require(id).run(this.state);
    return true;
  }

  /** First command whose chord matches the event, in registration order. */
  findByKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): CommandDefinition | undefined {
    return this.all().find((command) => command.keys && matchesKey(event, command.keys));
  }
}
