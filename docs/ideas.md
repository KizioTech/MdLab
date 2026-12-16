# Ideas

Deferred work discovered while reorganising the top bar into a ribbon. Nothing
here is scheduled; each item needs its own decision and estimate.

## Commands and chrome

- **Tab context menu** — close, close others, close to the right, copy path,
  reveal in file manager. The tab bar currently only supports click and the
  small close button.
- **Validation panel as a real pane** — today the validation report lives inside
  the project sidebar, so hiding the sidebar hides the results. A dockable panel
  (bottom or right) would make Review ▸ Validate useful in Writer/Reader.
- **Keyboard shortcut editor** — shortcuts are read-only text in
  Settings ▸ Shortcuts. Editing them requires persisted overrides, conflict
  detection and a reset path.
- **Command palette ranking** — the registry already exposes labels, tabs and
  groups; a scored match (prefix before substring, recent commands first) would
  make search feel sharper than a plain filter.
- **Ribbon customisation** — drag commands between groups, hide groups, reset to
  default. Explicitly out of scope for the first ribbon.

## Editor

- **Undo/redo history per tab** — CodeMirror keeps history per editor state, but
  the app does not surface depth or a history list.
- **Insert ▸ Diagram templates** — the Mermaid inserter ships a single starter
  graph. Per-diagram pickers (flowchart, sequence, class, state) would need a
  small dialog.
- **Quiz block builder** — the Insert tab writes the documented `quiz` fence.
  A form for id/type/options/answer would prevent the most common schema errors
  before validation runs.

## Start screen

- **Pinned documents** — the start screen shows recent documents and projects.
  Pinning a few files above the recent list would help larger workspaces.
- **Per-preset ribbon memory** — the ribbon remembers collapsed/expanded state
  per layout preset. A "reset layout" action could restore the defaults.
