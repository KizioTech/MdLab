import {
  COMMAND_TABS,
  type CommandDefinition,
  type CommandRegistry,
  type CommandTab,
} from "./registry.ts";

export interface CommandSearchHit {
  command: CommandDefinition;
  tabLabel: string;
  shortcut: string | null;
  enabled: boolean;
  reason?: string;
  checked: boolean;
  score: number;
}

const TAB_LABEL_MAP = new Map<CommandTab, string>(
  COMMAND_TABS.map((entry) => [entry.id, entry.label]),
);

export function tabLabelFor(tab: CommandTab): string {
  return TAB_LABEL_MAP.get(tab) ?? tab;
}

function scoreCommand(command: CommandDefinition, tabLabel: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) {
    return 1;
  }

  const label = command.label.toLowerCase();
  const title = (command.title ?? "").toLowerCase();
  const group = command.group.toLowerCase();
  const tab = tabLabel.toLowerCase();
  const id = command.id.toLowerCase();

  let score = 0;
  if (label === q) {
    score = 120;
  } else if (label.startsWith(q)) {
    score = 100;
  } else if (label.includes(` ${q}`)) {
    score = 80;
  } else if (label.includes(q)) {
    score = 65;
  } else if (title.includes(q)) {
    score = 45;
  } else if (group.includes(q) || tab.includes(q)) {
    score = 30;
  } else if (id.includes(q)) {
    score = 20;
  } else {
    const tokens = q.split(/\s+/).filter(Boolean);
    if (tokens.length > 1) {
      const haystack = `${label} ${title} ${group} ${tab} ${id}`;
      if (tokens.every((token) => haystack.includes(token))) {
        score = 35;
      }
    }
  }

  return score;
}

/**
 * Searches every command in `registry` by label, title, group, tab or id.
 * Enabled matches with stronger label hits sort first; disabled commands
 * remain discoverable so authors can inspect their shortcut and reason.
 */
export function searchCommands(
  registry: CommandRegistry,
  query: string,
  limit = 60,
): CommandSearchHit[] {
  const hits: CommandSearchHit[] = [];

  for (const command of registry.all()) {
    const tabLabel = tabLabelFor(command.tab);
    const score = scoreCommand(command, tabLabel, query);
    if (score <= 0) {
      continue;
    }
    const availability = registry.availability(command.id);
    hits.push({
      command,
      tabLabel,
      shortcut: command.shortcut ?? null,
      enabled: availability.enabled,
      reason: availability.reason,
      checked: registry.isChecked(command.id),
      score,
    });
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.enabled !== b.enabled) {
      return a.enabled ? -1 : 1;
    }
    return a.command.label.localeCompare(b.command.label);
  });

  return limit > 0 ? hits.slice(0, limit) : hits;
}
