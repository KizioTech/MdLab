import type { RecentFileEntry, StartScreenRecentItem } from "../utils/startScreen";
import {
  buildStartScreenRecentFiles,
  buildStartScreenRecentProjects,
} from "../utils/startScreen";

export interface StartScreenCallbacks {
  onNewFile: () => void;
  onNewFromTemplate: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onOpenSample: () => void;
  onOpenProject: (path: string) => void;
  onRemoveProject: (path: string) => void;
  onOpenRecentFile: (path: string) => void;
  onRemoveRecentFile: (path: string) => void;
  onOpenWhatsNew: () => void;
  onOpenShortcuts: () => void;
  onOpenGitHub: () => void;
}

/**
 * Welcome & Start Screen shown whenever no documents are open (except in Dashboard preset).
 */
export class StartScreen {
  readonly element: HTMLElement;
  private readonly callbacks: StartScreenCallbacks;
  private readonly recentProjectsEl: HTMLElement;
  private readonly recentFilesEl: HTMLElement;

  constructor(callbacks: StartScreenCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement("section");
    this.element.className = "start-screen hidden";
    this.element.setAttribute("aria-label", "Start screen");

    const inner = document.createElement("div");
    inner.className = "start-screen-inner";

    const header = document.createElement("div");
    header.className = "start-screen-header";
    const title = document.createElement("h1");
    title.className = "start-screen-title";
    title.textContent = "MarkdownLab";
    const subtitle = document.createElement("p");
    subtitle.className = "start-screen-subtitle";
    subtitle.textContent =
      "Offline-first workspace for technical notes, math, structured quizzes, and clean exports.";
    header.append(title, subtitle);

    const columns = document.createElement("div");
    columns.className = "start-screen-columns";

    // --- Left column: primary start actions ---
    const leftCol = document.createElement("div");
    leftCol.className = "start-screen-col";
    const startHeading = document.createElement("h2");
    startHeading.className = "start-screen-section-title";
    startHeading.textContent = "Start";

    const actions = document.createElement("div");
    actions.className = "start-screen-actions";

    const addAction = (
      label: string,
      description: string,
      shortcut: string | null,
      handler: () => void,
    ): void => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "start-action-btn";
      btn.addEventListener("click", handler);

      const textWrap = document.createElement("div");
      textWrap.className = "start-action-text";
      const main = document.createElement("span");
      main.className = "start-action-label";
      main.textContent = label;
      const desc = document.createElement("span");
      desc.className = "start-action-desc";
      desc.textContent = description;
      textWrap.append(main, desc);

      btn.appendChild(textWrap);
      if (shortcut) {
        const kbd = document.createElement("kbd");
        kbd.textContent = shortcut;
        btn.appendChild(kbd);
      }
      actions.appendChild(btn);
    };

    addAction(
      "New blank document",
      "Start writing an untitled Markdown note.",
      "Ctrl+N",
      callbacks.onNewFile,
    );
    addAction(
      "New from template",
      "Scaffold front matter with schema validation and unique ID.",
      "Ctrl+Shift+N",
      callbacks.onNewFromTemplate,
    );
    addAction(
      "Open file",
      "Browse and open one or more Markdown documents.",
      "Ctrl+O",
      callbacks.onOpenFile,
    );
    addAction(
      "Open folder",
      "Open a project folder with tree, search, and validation.",
      "Ctrl+Shift+O",
      callbacks.onOpenFolder,
    );
    addAction(
      "Open sample",
      "Explore math, callouts, quizzes, and diagrams in sample.md.",
      null,
      callbacks.onOpenSample,
    );

    leftCol.append(startHeading, actions);

    // --- Right column: recent projects and recent files ---
    const rightCol = document.createElement("div");
    rightCol.className = "start-screen-col";

    const projHeading = document.createElement("h2");
    projHeading.className = "start-screen-section-title";
    projHeading.textContent = "Recent Workspaces";
    this.recentProjectsEl = document.createElement("div");
    this.recentProjectsEl.className = "start-recent-list";

    const filesHeading = document.createElement("h2");
    filesHeading.className = "start-screen-section-title";
    filesHeading.textContent = "Recent Files";
    this.recentFilesEl = document.createElement("div");
    this.recentFilesEl.className = "start-recent-list";

    rightCol.append(projHeading, this.recentProjectsEl, filesHeading, this.recentFilesEl);
    columns.append(leftCol, rightCol);

    // --- Footer ---
    const footer = document.createElement("div");
    footer.className = "start-screen-footer";

    const footerBtn = (label: string, onClick: () => void): HTMLButtonElement => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "start-footer-link";
      btn.textContent = label;
      btn.addEventListener("click", onClick);
      return btn;
    };

    footer.append(
      footerBtn("What's new", callbacks.onOpenWhatsNew),
      footerBtn("Keyboard shortcuts", callbacks.onOpenShortcuts),
      footerBtn("GitHub", callbacks.onOpenGitHub),
    );

    inner.append(header, columns, footer);
    this.element.appendChild(inner);
  }

  setVisible(visible: boolean): void {
    this.element.classList.toggle("hidden", !visible);
  }

  setData(params: {
    recentProjects: string[];
    recentProjectTimestamps?: Record<string, number>;
    recentFiles?: RecentFileEntry[];
  }): void {
    const projectItems = buildStartScreenRecentProjects(
      params.recentProjects,
      params.recentProjectTimestamps,
    );
    const fileItems = buildStartScreenRecentFiles(params.recentFiles);

    this.renderRecentList(
      this.recentProjectsEl,
      projectItems,
      "No recent workspaces yet. Use Open folder to get started.",
      (path) => this.callbacks.onOpenProject(path),
      (path) => this.callbacks.onRemoveProject(path),
    );

    this.renderRecentList(
      this.recentFilesEl,
      fileItems,
      "No recent files yet.",
      (path) => this.callbacks.onOpenRecentFile(path),
      (path) => this.callbacks.onRemoveRecentFile(path),
    );
  }

  private renderRecentList(
    container: HTMLElement,
    items: StartScreenRecentItem[],
    emptyText: string,
    onOpen: (path: string) => void,
    onRemove: (path: string) => void,
  ): void {
    container.replaceChildren();
    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "start-recent-empty";
      empty.textContent = emptyText;
      container.appendChild(empty);
      return;
    }

    for (const item of items) {
      const row = document.createElement("div");
      row.className = "start-recent-row";

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "start-recent-open";
      openBtn.title = item.path;
      openBtn.addEventListener("click", () => onOpen(item.path));

      const topLine = document.createElement("div");
      topLine.className = "start-recent-top";
      const nameEl = document.createElement("span");
      nameEl.className = "start-recent-name";
      nameEl.textContent = item.name;
      const timeEl = document.createElement("span");
      timeEl.className = "start-recent-time";
      timeEl.textContent = item.formattedTime;
      topLine.append(nameEl, timeEl);

      const pathEl = document.createElement("div");
      pathEl.className = "start-recent-path";
      pathEl.textContent = item.path;

      openBtn.append(topLine, pathEl);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "start-recent-remove";
      removeBtn.textContent = "×";
      removeBtn.title = `Remove ${item.name} from recent list`;
      removeBtn.setAttribute("aria-label", `Remove ${item.name} from recent list`);
      removeBtn.addEventListener("click", () => onRemove(item.path));

      row.append(openBtn, removeBtn);
      container.appendChild(row);
    }
  }
}
