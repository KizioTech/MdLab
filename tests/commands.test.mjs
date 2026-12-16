import test from "node:test";
import assert from "node:assert/strict";

import {
  CommandRegistry,
  COMMAND_TABS,
  createDefaultCommandState,
  formatKeys,
  matchesKey,
} from "../src/commands/registry.ts";
import {
  CALLOUT_KINDS,
  RIBBON_PLACEMENT,
  calloutCommandId,
  createAppCommands,
  layoutCommandId,
  themeCommandId,
  viewModeCommandId,
} from "../src/commands/catalog.ts";
import { searchCommands } from "../src/commands/search.ts";
import { selectCollapsedGroups } from "../src/commands/responsive.ts";

/** Records every handler call so tests can assert dispatch without a DOM. */
function handlerSpy() {
  const calls = [];
  const proxy = new Proxy(
    {},
    {
      get(target, prop) {
        if (prop === "calls") {
          return calls;
        }
        if (!(prop in target)) {
          target[prop] = (...args) => calls.push({ name: prop, args });
        }
        return target[prop];
      },
    },
  );
  return proxy;
}

function createRegistry(handlers = handlerSpy(), state = createDefaultCommandState()) {
  return new CommandRegistry(createAppCommands(handlers), state);
}

function state(overrides = {}) {
  return { ...createDefaultCommandState(), ...overrides };
}

function keyEvent(key, modifiers = {}) {
  return {
    key,
    ctrlKey: modifiers.ctrl ?? false,
    metaKey: false,
    shiftKey: modifiers.shift ?? false,
    altKey: modifiers.alt ?? false,
  };
}

test("formats shortcuts exactly like the existing tooltips", () => {
  assert.equal(formatKeys({ key: "s", ctrl: true }), "Ctrl+S");
  assert.equal(formatKeys({ key: "o", ctrl: true, shift: true }), "Ctrl+Shift+O");
  assert.equal(formatKeys({ key: ",", ctrl: true }), "Ctrl+,");
  assert.equal(formatKeys({ key: "1", ctrl: true }), "Ctrl+1");
  assert.equal(formatKeys({ key: "\\", ctrl: true }), "Ctrl+\\");
  assert.equal(formatKeys({ key: "tab", ctrl: true, shift: true }), "Ctrl+Shift+Tab");
});

test("matches Ctrl and Cmd but requires exact modifiers", () => {
  assert.equal(matchesKey(keyEvent("s", { ctrl: true }), { key: "s", ctrl: true }), true);
  assert.equal(
    matchesKey({ ...keyEvent("S", { ctrl: true, shift: true }) }, { key: "s", ctrl: true, shift: true }),
    true,
  );
  assert.equal(
    matchesKey(keyEvent("s", { ctrl: true, shift: true }), { key: "s", ctrl: true }),
    false,
  );
  assert.equal(matchesKey(keyEvent("s"), { key: "s", ctrl: true }), false);
  assert.equal(
    matchesKey({ ...keyEvent("s"), metaKey: true }, { key: "s", ctrl: true }),
    true,
  );
});

test("registry rejects duplicate command ids", () => {
  assert.throws(
    () =>
      new CommandRegistry([
        { id: "a", label: "A", tab: "file", group: "G", run: () => {} },
        { id: "a", label: "B", tab: "file", group: "G", run: () => {} },
      ]),
    /Duplicate command id: a/,
  );
});

test("disabled commands do not run and explain why", () => {
  const handlers = handlerSpy();
  const registry = createRegistry(handlers, state({ hasWorkspace: false }));

  assert.equal(registry.isEnabled("review.validate"), false);
  assert.match(registry.disabledTooltip("review.validate"), /workspace folder/);
  assert.equal(registry.execute("review.validate"), false);
  assert.equal(handlers.calls.length, 0);

  registry.setState(state({ hasWorkspace: true }));
  assert.equal(registry.execute("review.validate"), true);
  assert.deepEqual(
    handlers.calls.map((call) => call.name),
    ["validateWorkspace"],
  );
});

test("state listeners fire until unsubscribed", () => {
  const registry = createRegistry();
  const seen = [];
  const unsubscribe = registry.subscribe((next) => seen.push(next.hasDocument));

  registry.setState(state({ hasDocument: true }));
  unsubscribe();
  registry.setState(state({ hasDocument: false }));

  assert.deepEqual(seen, [true]);
  assert.equal(registry.getState().hasDocument, false);
});

test("save mirrors the old Save-button rule", () => {
  const registry = createRegistry();
  const cases = [
    [{ hasDocument: false, isDirty: false, documentPath: null }, false],
    [{ hasDocument: true, isDirty: false, documentPath: "C:/a.md" }, false],
    [{ hasDocument: true, isDirty: true, documentPath: "C:/a.md" }, true],
    [{ hasDocument: true, isDirty: false, documentPath: null }, true],
  ];
  for (const [overrides, expected] of cases) {
    registry.setState(state(overrides));
    assert.equal(registry.isEnabled("file.save"), expected, JSON.stringify(overrides));
  }
});

test("split orientation stays disabled outside split view", () => {
  const registry = createRegistry();
  registry.setState(state({ hasDocument: true, viewMode: "code" }));
  assert.equal(registry.isEnabled("view.splitOrientation"), false);
  registry.setState(state({ hasDocument: true, viewMode: "split" }));
  assert.equal(registry.isEnabled("view.splitOrientation"), true);
});

test("tab cycling needs more than one document", () => {
  const handlers = handlerSpy();
  const registry = createRegistry(handlers);
  registry.setState(state({ documentCount: 1 }));
  assert.equal(registry.isEnabled("tab.next"), false);
  registry.setState(state({ documentCount: 2 }));
  assert.equal(registry.execute("tab.next"), true);
  assert.deepEqual(
    handlers.calls.map((call) => call.name),
    ["nextTab"],
  );
});

test("tooltips keep the wording users already see", () => {
  const registry = createRegistry();
  assert.equal(registry.tooltip("file.new"), "New File (Ctrl+N)");
  assert.equal(registry.tooltip("file.newTemplate"), "New from Template… (Ctrl+Shift+N)");
  assert.equal(registry.tooltip("file.openFolder"), "Open Folder… (Ctrl+Shift+O)");
  assert.equal(registry.tooltip("file.export"), "Export, Batch, Merge & Split (Ctrl+E)");
  assert.equal(registry.tooltip("file.printPreview"), "Print Preview (equations & project print CSS)");
  assert.equal(registry.tooltip("workspace.sidebar"), "Toggle Project Sidebar (Ctrl+B)");
  assert.equal(registry.tooltip("workspace.outline"), "Toggle Table of Contents (Ctrl+Shift+L)");
  assert.equal(registry.tooltip("app.settings"), "Settings (Ctrl+,)");
  assert.equal(registry.tooltip("help.about"), "About, Release Notes & Credits");
  assert.equal(registry.tooltip("home.find"), "Find & Replace (Ctrl+F / Ctrl+H)");
  assert.equal(registry.tooltip("view.code"), "Code mode (Ctrl+1)");
  assert.equal(registry.tooltip("view.splitOrientation"), "Toggle Vertical / Horizontal Split");
});

test("keyboard chords resolve to the right command", () => {
  const registry = createRegistry();
  assert.equal(registry.findByKey(keyEvent("n", { ctrl: true }))?.id, "file.new");
  assert.equal(
    registry.findByKey(keyEvent("N", { ctrl: true, shift: true }))?.id,
    "file.newTemplate",
  );
  assert.equal(registry.findByKey(keyEvent("o", { ctrl: true }))?.id, "file.open");
  assert.equal(registry.findByKey(keyEvent("s", { ctrl: true, shift: true }))?.id, "file.saveAs");
  assert.equal(registry.findByKey(keyEvent("p", { ctrl: true }))?.id, "workspace.quickSwitcher");
  assert.equal(registry.findByKey(keyEvent("\\", { ctrl: true }))?.id, "view.cycleModes");
  assert.equal(registry.findByKey(keyEvent("Tab", { ctrl: true }))?.id, "tab.next");
  assert.equal(
    registry.findByKey(keyEvent("Tab", { ctrl: true, shift: true }))?.id,
    "tab.previous",
  );
  assert.equal(registry.findByKey(keyEvent("n")), undefined);
});

test("no two commands claim the same chord", () => {
  const registry = createRegistry();
  const seen = new Map();
  for (const command of registry.all()) {
    if (!command.keys) {
      continue;
    }
    const chord = formatKeys(command.keys);
    assert.equal(seen.has(chord), false, `${chord} is used by ${seen.get(chord)} and ${command.id}`);
    seen.set(chord, command.id);
  }
});

test("catalog commands are complete and well formed", () => {
  const registry = createRegistry();
  const tabIds = new Set(COMMAND_TABS.map((tab) => tab.id));

  for (const command of registry.all()) {
    assert.ok(command.label.length > 0, `${command.id} needs a label`);
    assert.ok(command.group.length > 0, `${command.id} needs a group`);
    assert.ok(tabIds.has(command.tab), `${command.id} has an unknown tab`);
  }

  const required = [
    "file.new",
    "file.newTemplate",
    "file.open",
    "file.openFolder",
    "file.save",
    "file.saveAs",
    "file.closeWorkspace",
    "file.export",
    "file.printPreview",
    "home.undo",
    "home.redo",
    "home.bold",
    "home.italic",
    "home.strikethrough",
    "home.inlineCode",
    "home.heading1",
    "home.heading2",
    "home.heading3",
    "home.bulletList",
    "home.orderedList",
    "home.taskList",
    "home.quote",
    "home.align.left",
    "home.align.center",
    "home.align.right",
    "home.align.justify",
    "home.find",
    "insert.table",
    "insert.link",
    "insert.image",
    "insert.codeBlock",
    "insert.math",
    "insert.mermaid",
    "insert.hr",
    "insert.quiz",
    "workspace.sidebar",
    "workspace.outline",
    "workspace.quickSwitcher",
    "workspace.dashboard",
    "workspace.reveal",
    "workspace.collapseAll",
    "workspace.fileFilter",
    "workspace.close",
    "review.validate",
    "review.validationPanel",
    "review.printPreview",
    "review.lint.h1InBody",
    "review.lint.skippedHeadingLevels",
    "review.lint.missingDescription",
    "review.lint.orphanSolution",
    "view.code",
    "view.split",
    "view.preview",
    "view.splitOrientation",
    "view.stylesheets",
    "help.sample",
    "help.shortcuts",
    "help.whatsNew",
    "help.about",
    "help.reportIssue",
  ];

  for (const id of required) {
    assert.ok(registry.get(id), `missing command ${id}`);
  }
  for (const kind of CALLOUT_KINDS) {
    assert.ok(registry.get(calloutCommandId(kind)), `missing callout ${kind}`);
  }
  for (const preset of ["developer", "writer", "reader", "dashboard"]) {
    assert.ok(registry.get(layoutCommandId(preset)), `missing layout ${preset}`);
  }
  for (const mode of ["code", "split", "preview"]) {
    assert.ok(registry.get(viewModeCommandId(mode)), `missing view mode ${mode}`);
  }
  for (const theme of ["system", "light", "dark", "solarized-light", "solarized-dark", "dracula", "nord", "sepia", "high-contrast"]) {
    assert.ok(registry.get(themeCommandId(theme)), `missing theme ${theme}`);
  }
});

test("checkable commands report state and toggle handlers get the flip", () => {
  const handlers = handlerSpy();
  const registry = createRegistry(
    handlers,
    state({
      hasDocument: true,
      sidebarVisible: false,
      tocVisible: true,
      viewMode: "preview",
      theme: "nord",
      layoutPreset: "reader",
      autosave: false,
      splitOrientation: "horizontal",
      lintRules: { h1InBody: true, skippedHeadingLevels: false, missingDescription: true, orphanSolution: true },
    }),
  );

  assert.equal(registry.isChecked("workspace.sidebar"), false);
  assert.equal(registry.isChecked("workspace.outline"), true);
  assert.equal(registry.isChecked("view.preview"), true);
  assert.equal(registry.isChecked("view.code"), false);
  assert.equal(registry.isChecked(themeCommandId("nord")), true);
  assert.equal(registry.isChecked(themeCommandId("dark")), false);
  assert.equal(registry.isChecked(layoutCommandId("reader")), true);
  assert.equal(registry.isChecked("view.splitOrientation"), true);
  assert.equal(registry.isChecked("review.lint.skippedHeadingLevels"), false);

  registry.execute("review.lint.skippedHeadingLevels");
  assert.deepEqual(handlers.calls, [
    { name: "setLintRule", args: ["skippedHeadingLevels", true] },
  ]);
});

test("split orientation icon follows state", () => {
  const registry = createRegistry();
  registry.setState(state({ splitOrientation: "vertical" }));
  const vertical = registry.icon("view.splitOrientation");
  registry.setState(state({ splitOrientation: "horizontal" }));
  const horizontal = registry.icon("view.splitOrientation");
  assert.ok(vertical && horizontal);
  assert.notEqual(vertical.body, horizontal.body);
});

test("ribbon placement only names real commands", () => {
  const registry = createRegistry();
  for (const id of Object.keys(RIBBON_PLACEMENT)) {
    assert.ok(registry.get(id), `ribbon placement for unknown command ${id}`);
  }
});

test("commands in one ribbon group share a presentation", () => {
  const registry = createRegistry();
  const groups = new Map();
  for (const command of registry.all()) {
    const key = `${command.tab}/${command.group}`;
    const mode = command.placement?.dropdown
      ? "dropdown"
      : command.placement?.segmented
        ? "segmented"
        : "buttons";
    const seen = groups.get(key);
    if (seen) {
      assert.equal(seen, mode, `${key} mixes ${seen} and ${mode}`);
    } else {
      groups.set(key, mode);
    }
  }
});

test("dropdown and segmented groups are usable", () => {
  const registry = createRegistry();
  const groups = new Map();
  for (const command of registry.all()) {
    const key = `${command.tab}/${command.group}`;
    const list = groups.get(key) ?? [];
    list.push(command);
    groups.set(key, list);
  }

  for (const [key, commands] of groups) {
    const mode = commands[0].placement;
    if (mode?.dropdown) {
      assert.ok(commands.length > 1, `${key} is a dropdown with one item`);
    }
    if (mode?.segmented) {
      assert.ok(commands.length > 1, `${key} is segmented with one item`);
      for (const command of commands) {
        assert.equal(command.kind, "radio", `${command.id} in a segmented group must be radio`);
      }
    }
  }
});

test("every command has a non-empty group and label in one tab", () => {
  const registry = createRegistry();
  const tabIds = new Set(COMMAND_TABS.map((tab) => tab.id));
  for (const command of registry.all()) {
    assert.ok(command.group.trim().length > 0, `${command.id} needs a group`);
    assert.ok(tabIds.has(command.tab), `${command.id} has an unknown tab`);
  }
});

test("command search finds every registered command with tab and shortcut", () => {
  const handlers = handlerSpy();
  const registry = createRegistry(handlers, state({ hasDocument: true, hasWorkspace: true }));

  for (const command of registry.all()) {
    const hits = searchCommands(registry, command.label, 0);
    const match = hits.find((hit) => hit.command.id === command.id);
    assert.ok(match, `expected searchCommands("${command.label}") to find ${command.id}`);
    assert.ok(match.tabLabel.length > 0);
    assert.equal(match.shortcut, command.shortcut ?? null);
  }

  const saveHits = searchCommands(registry, "Save", 10);
  assert.equal(saveHits[0].command.id, "file.save");
  assert.equal(saveHits[0].tabLabel, "File");
  assert.equal(saveHits[0].shortcut, "Ctrl+S");

  assert.equal(registry.execute(saveHits[0].command.id), true);
  assert.equal(handlers.calls[0].name, "save");
});

test("responsive group selector leaves groups expanded when space allows and collapses rightmost first", () => {
  const groups = [
    { group: "History", expandedWidth: 110, compactWidth: 85, collapsible: true },
    { group: "Text", expandedWidth: 210, compactWidth: 85, collapsible: true },
    { group: "Headings", expandedWidth: 160, compactWidth: 92, collapsible: true },
    { group: "Alignment", expandedWidth: 120, compactWidth: 120, collapsible: false },
    { group: "Editing", expandedWidth: 130, compactWidth: 88, collapsible: true },
  ];

  assert.equal(selectCollapsedGroups(900, groups).size, 0);

  const narrow = selectCollapsedGroups(620, groups);
  assert.equal(narrow.has("Editing"), true);
  assert.equal(narrow.has("Alignment"), false);
  assert.equal(narrow.has("Headings"), true);
  assert.equal(narrow.has("History"), false);
});
