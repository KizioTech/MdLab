import type { ProjectTree, TreeNode, WorkspaceValidationReport } from "../types";

export interface FileTreeCallbacks {
  onOpenFolder: () => void;
  onCloseWorkspace: () => void;
  onRevealWorkspace: () => void;
  onOpenProjectPath: (path: string) => void;
  onRemoveRecentProject: (path: string) => void;
  onClearRecentProjects: () => void;
  onOpenFile: (path: string, line?: number) => void;
  onCreateFileInProject: (relativeName: string) => void;
  onNewFromTemplate: () => void;
  onRefreshProject: () => void;
  onValidateProject: () => void;
}

/**
 * Collapsible project file tree sidebar with lazy folder expansion for large repositories.
 */
export class FileTree {
  readonly element: HTMLElement;
  private readonly callbacks: FileTreeCallbacks;
  private readonly headerTitleEl: HTMLElement;
  private readonly countBadgeEl: HTMLElement;
  private readonly newFileBtn: HTMLButtonElement;
  private readonly newTemplateBtn: HTMLButtonElement;
  private readonly validateBtn: HTMLButtonElement;
  private readonly refreshBtn: HTMLButtonElement;
  private readonly collapseBtn: HTMLButtonElement;
  private readonly revealBtn: HTMLButtonElement;
  private readonly closeWorkspaceBtn: HTMLButtonElement;
  private readonly filterWrapEl: HTMLElement;
  private readonly filterInputEl: HTMLInputElement;
  private readonly bodyEl: HTMLElement;
  private readonly validationEl: HTMLElement;

  private project: ProjectTree | null = null;
  private recentProjects: string[] = [];
  private activeFilePath: string | null = null;
  private filterQuery = "";
  private validationReport: WorkspaceValidationReport | null = null;
  private readonly expandedDirs = new Set<string>();

  constructor(callbacks: FileTreeCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement("aside");
    this.element.className = "sidebar";
    this.element.setAttribute("aria-label", "Project files");

    const header = document.createElement("div");
    header.className = "sidebar-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "sidebar-title-wrap";

    this.headerTitleEl = document.createElement("span");
    this.headerTitleEl.className = "sidebar-title";
    this.headerTitleEl.textContent = "Workspace";

    this.countBadgeEl = document.createElement("span");
    this.countBadgeEl.className = "sidebar-count";
    this.countBadgeEl.hidden = true;

    titleWrap.appendChild(this.headerTitleEl);
    titleWrap.appendChild(this.countBadgeEl);

    const actions = document.createElement("div");
    actions.className = "sidebar-actions";

    this.newFileBtn = document.createElement("button");
    this.newFileBtn.type = "button";
    this.newFileBtn.className = "icon-btn";
    this.newFileBtn.textContent = "+";
    this.newFileBtn.title = "New Markdown file in project";
    this.newFileBtn.disabled = true;
    this.newFileBtn.addEventListener("click", () => this.promptNewFile());

    this.newTemplateBtn = document.createElement("button");
    this.newTemplateBtn.type = "button";
    this.newTemplateBtn.className = "icon-btn";
    this.newTemplateBtn.textContent = "⊞";
    this.newTemplateBtn.title = "New document from template (Ctrl+Shift+N)";
    this.newTemplateBtn.addEventListener("click", () => this.callbacks.onNewFromTemplate());

    this.validateBtn = document.createElement("button");
    this.validateBtn.type = "button";
    this.validateBtn.className = "icon-btn";
    this.validateBtn.textContent = "✓";
    this.validateBtn.title = "Validate project documents";
    this.validateBtn.disabled = true;
    this.validateBtn.addEventListener("click", () => this.callbacks.onValidateProject());

    this.refreshBtn = document.createElement("button");
    this.refreshBtn.type = "button";
    this.refreshBtn.className = "icon-btn";
    this.refreshBtn.textContent = "↻";
    this.refreshBtn.title = "Refresh workspace tree";
    this.refreshBtn.disabled = true;
    this.refreshBtn.addEventListener("click", () => this.callbacks.onRefreshProject());

    this.collapseBtn = document.createElement("button");
    this.collapseBtn.type = "button";
    this.collapseBtn.className = "icon-btn";
    this.collapseBtn.textContent = "⊟";
    this.collapseBtn.title = "Collapse all folders";
    this.collapseBtn.disabled = true;
    this.collapseBtn.addEventListener("click", () => {
      this.expandedDirs.clear();
      this.render();
    });

    this.revealBtn = document.createElement("button");
    this.revealBtn.type = "button";
    this.revealBtn.className = "icon-btn";
    this.revealBtn.textContent = "↗";
    this.revealBtn.title = "Reveal workspace folder in file manager";
    this.revealBtn.disabled = true;
    this.revealBtn.addEventListener("click", () => this.callbacks.onRevealWorkspace());

    const openFolderBtn = document.createElement("button");
    openFolderBtn.type = "button";
    openFolderBtn.className = "icon-btn";
    openFolderBtn.textContent = "📁";
    openFolderBtn.title = "Open folder as workspace (Ctrl+Shift+O)";
    openFolderBtn.addEventListener("click", () => this.callbacks.onOpenFolder());

    this.closeWorkspaceBtn = document.createElement("button");
    this.closeWorkspaceBtn.type = "button";
    this.closeWorkspaceBtn.className = "icon-btn";
    this.closeWorkspaceBtn.textContent = "✕";
    this.closeWorkspaceBtn.title = "Close workspace";
    this.closeWorkspaceBtn.disabled = true;
    this.closeWorkspaceBtn.addEventListener("click", () => this.callbacks.onCloseWorkspace());

    actions.appendChild(this.newFileBtn);
    actions.appendChild(this.newTemplateBtn);
    actions.appendChild(this.validateBtn);
    actions.appendChild(this.refreshBtn);
    actions.appendChild(this.collapseBtn);
    actions.appendChild(this.revealBtn);
    actions.appendChild(openFolderBtn);
    actions.appendChild(this.closeWorkspaceBtn);

    header.appendChild(titleWrap);
    header.appendChild(actions);

    this.filterWrapEl = document.createElement("div");
    this.filterWrapEl.className = "sidebar-filter-wrap hidden";
    this.filterInputEl = document.createElement("input");
    this.filterInputEl.type = "search";
    this.filterInputEl.className = "sidebar-filter-input";
    this.filterInputEl.placeholder = "Filter workspace files…";
    this.filterInputEl.setAttribute("aria-label", "Filter workspace files");
    this.filterInputEl.addEventListener("input", () => {
      this.filterQuery = this.filterInputEl.value;
      this.render();
    });
    this.filterWrapEl.appendChild(this.filterInputEl);

    this.bodyEl = document.createElement("div");
    this.bodyEl.className = "sidebar-body";

    this.validationEl = document.createElement("div");
    this.validationEl.className = "sidebar-validation-panel hidden";

    this.element.appendChild(header);
    this.element.appendChild(this.filterWrapEl);
    this.element.appendChild(this.bodyEl);
    this.element.appendChild(this.validationEl);

    this.render();
  }

  setProject(project: ProjectTree | null, recentProjects: string[]): void {
    const isNewRoot = project?.rootPath !== this.project?.rootPath;
    this.project = project;
    this.recentProjects = recentProjects;
    if (isNewRoot) {
      this.expandedDirs.clear();
      this.filterQuery = "";
      this.filterInputEl.value = "";
      this.validationReport = null;
      this.renderValidationPanel();
    }
    this.render();
  }

  setValidationReport(report: WorkspaceValidationReport | null): void {
    this.validationReport = report;
    this.renderValidationPanel();
  }

  hasValidationReport(): boolean {
    return this.validationReport !== null;
  }

  isValidationPanelVisible(): boolean {
    return this.validationReport !== null && !this.validationEl.classList.contains("hidden");
  }

  toggleValidationPanelVisible(): boolean {
    if (!this.validationReport) {
      return false;
    }
    const willShow = this.validationEl.classList.contains("hidden");
    this.validationEl.classList.toggle("hidden", !willShow);
    return willShow;
  }

  /** Collapses every expanded folder. Used by the ribbon and command search. */
  collapseAll(): void {
    this.expandedDirs.clear();
    this.render();
  }

  /** Puts the cursor in the workspace file filter. */
  focusFilter(): void {
    this.filterInputEl.focus();
    this.filterInputEl.select();
  }

  setActiveFile(path: string | null): void {
    this.activeFilePath = path;
    if (path && this.project && path.startsWith(this.project.rootPath)) {
      this.expandAncestors(path);
    }
    this.render();
  }

  private expandAncestors(filePath: string): void {
    if (!this.project) {
      return;
    }
    const rel = filePath.slice(this.project.rootPath.length).replace(/^[\\/]+/, "");
    const parts = rel.split(/[\\/]/);
    parts.pop();
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      this.expandedDirs.add(acc);
    }
  }

  private promptNewFile(): void {
    if (!this.project) {
      return;
    }
    const existingInput = this.bodyEl.querySelector(".new-file-inline");
    if (existingInput) {
      (existingInput.querySelector("input") as HTMLInputElement | null)?.focus();
      return;
    }

    const row = document.createElement("div");
    row.className = "new-file-inline";

    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "notes/new-note.md";
    input.className = "new-file-input";

    const submit = () => {
      const value = input.value.trim();
      row.remove();
      if (value) {
        this.callbacks.onCreateFileInProject(value);
      }
    };

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      } else if (e.key === "Escape") {
        row.remove();
      }
    });
    input.addEventListener("blur", () => row.remove());

    row.appendChild(input);
    this.bodyEl.prepend(row);
    input.focus();
  }

  private render(): void {
    this.bodyEl.innerHTML = "";

    if (!this.project) {
      this.headerTitleEl.textContent = "Workspace";
      this.headerTitleEl.title = "No workspace open";
      this.countBadgeEl.hidden = true;
      this.newFileBtn.disabled = true;
      this.validateBtn.disabled = true;
      this.refreshBtn.disabled = true;
      this.collapseBtn.disabled = true;
      this.revealBtn.disabled = true;
      this.closeWorkspaceBtn.disabled = true;
      this.filterWrapEl.classList.add("hidden");

      const empty = document.createElement("div");
      empty.className = "sidebar-empty";

      const p = document.createElement("p");
      p.textContent = "No workspace open.";
      empty.appendChild(p);

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "tb-btn primary-btn";
      openBtn.textContent = "Open Folder…";
      openBtn.addEventListener("click", () => this.callbacks.onOpenFolder());
      empty.appendChild(openBtn);

      if (this.recentProjects.length > 0) {
        const recentHeader = document.createElement("div");
        recentHeader.className = "recent-header-row";

        const recentTitle = document.createElement("div");
        recentTitle.className = "recent-section-title";
        recentTitle.textContent = "Recent Workspaces";

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "recent-clear-btn";
        clearBtn.textContent = "Clear";
        clearBtn.title = "Clear recent workspaces list";
        clearBtn.addEventListener("click", () => this.callbacks.onClearRecentProjects());

        recentHeader.append(recentTitle, clearBtn);
        empty.appendChild(recentHeader);

        const list = document.createElement("div");
        list.className = "recent-list";
        for (const projPath of this.recentProjects.slice(0, 8)) {
          const row = document.createElement("div");
          row.className = "recent-row";

          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "recent-item";
          const folderName = projPath.split(/[\\/]/).filter(Boolean).pop() ?? projPath;
          btn.textContent = folderName;
          btn.title = projPath;
          btn.addEventListener("click", () => this.callbacks.onOpenProjectPath(projPath));

          const removeBtn = document.createElement("button");
          removeBtn.type = "button";
          removeBtn.className = "recent-remove-btn";
          removeBtn.textContent = "×";
          removeBtn.title = `Remove ${folderName} from recent workspaces`;
          removeBtn.addEventListener("click", () => this.callbacks.onRemoveRecentProject(projPath));

          row.append(btn, removeBtn);
          list.appendChild(row);
        }
        empty.appendChild(list);
      }

      this.bodyEl.appendChild(empty);
      return;
    }

    this.headerTitleEl.textContent = this.project.rootName;
    this.headerTitleEl.title = this.project.rootPath;
    this.countBadgeEl.textContent = `${this.project.files.length}`;
    this.countBadgeEl.hidden = false;
    this.newFileBtn.disabled = false;
    this.validateBtn.disabled = false;
    this.refreshBtn.disabled = false;
    this.collapseBtn.disabled = false;
    this.revealBtn.disabled = false;
    this.closeWorkspaceBtn.disabled = false;
    this.filterWrapEl.classList.remove("hidden");

    if (this.project.tree.length === 0) {
      const none = document.createElement("div");
      none.className = "sidebar-empty";
      none.textContent = "No .md, .markdown, or .mdx files found.";
      this.bodyEl.appendChild(none);
      return;
    }

    const q = this.filterQuery.trim().toLowerCase();
    if (q) {
      const matches = this.project.files.filter(
        (f) => f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q),
      );
      if (matches.length === 0) {
        const none = document.createElement("div");
        none.className = "sidebar-empty";
        none.textContent = `No files match "${this.filterQuery.trim()}".`;
        this.bodyEl.appendChild(none);
        return;
      }
      const flatList = document.createElement("ul");
      flatList.className = "tree-list";
      flatList.setAttribute("role", "tree");
      for (const file of matches) {
        const li = document.createElement("li");
        li.className = "tree-item";
        const isActive = file.path === this.activeFilePath;
        const row = document.createElement("button");
        row.type = "button";
        row.className = isActive ? "tree-row tree-file active" : "tree-row tree-file";
        row.style.paddingLeft = "12px";
        row.title = file.relativePath;
        const label = document.createElement("span");
        label.className = "tree-label";
        label.textContent = file.relativePath;
        row.appendChild(label);
        row.addEventListener("click", () => this.callbacks.onOpenFile(file.path));
        li.appendChild(row);
        flatList.appendChild(li);
      }
      this.bodyEl.appendChild(flatList);
      return;
    }

    const treeRoot = document.createElement("ul");
    treeRoot.className = "tree-list";
    treeRoot.setAttribute("role", "tree");
    this.renderNodes(this.project.tree, treeRoot, 0);
    this.bodyEl.appendChild(treeRoot);
  }

  private renderNodes(nodes: TreeNode[], container: HTMLElement, depth: number): void {
    for (const node of nodes) {
      const li = document.createElement("li");
      li.setAttribute("role", "treeitem");
      li.className = "tree-item";

      if (node.isDir) {
        const isExpanded = this.expandedDirs.has(node.relativePath);
        li.setAttribute("aria-expanded", String(isExpanded));

        const row = document.createElement("button");
        row.type = "button";
        row.className = "tree-row tree-dir";
        row.style.paddingLeft = `${10 + depth * 14}px`;

        const chevron = document.createElement("span");
        chevron.className = "tree-chevron";
        chevron.textContent = isExpanded ? "▾" : "▸";

        const label = document.createElement("span");
        label.className = "tree-label";
        label.textContent = node.name;

        row.appendChild(chevron);
        row.appendChild(label);
        row.addEventListener("click", () => {
          if (isExpanded) {
            this.expandedDirs.delete(node.relativePath);
          } else {
            this.expandedDirs.add(node.relativePath);
          }
          this.render();
        });
        li.appendChild(row);

        if (isExpanded && node.children.length > 0) {
          const childList = document.createElement("ul");
          childList.className = "tree-list";
          childList.setAttribute("role", "group");
          this.renderNodes(node.children, childList, depth + 1);
          li.appendChild(childList);
        }
      } else {
        const isActive = node.path === this.activeFilePath;
        const row = document.createElement("button");
        row.type = "button";
        row.className = isActive ? "tree-row tree-file active" : "tree-row tree-file";
        row.style.paddingLeft = `${24 + depth * 14}px`;
        row.title = node.relativePath;

        const label = document.createElement("span");
        label.className = "tree-label";
        label.textContent = node.name;
        row.appendChild(label);

        row.addEventListener("click", () => this.callbacks.onOpenFile(node.path));
        li.appendChild(row);
      }

      container.appendChild(li);
    }
  }

  private renderValidationPanel(): void {
    this.validationEl.innerHTML = "";
    if (!this.validationReport || !this.project) {
      this.validationEl.classList.add("hidden");
      return;
    }

    const report = this.validationReport;
    const header = document.createElement("div");
    header.className = "sidebar-validation-header";
    const summary = document.createElement("span");
    summary.className = report.errorCount > 0 ? "val-summary-err" : "val-summary-ok";
    summary.textContent =
      report.issues.length === 0
        ? `✓ ${report.filesChecked} file(s) valid`
        : `${report.errorCount} error(s), ${report.warningCount} warning(s)`;

    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "icon-btn";
    dismiss.textContent = "×";
    dismiss.title = "Hide validation results";
    dismiss.addEventListener("click", () => {
      this.validationReport = null;
      this.renderValidationPanel();
    });

    header.append(summary, dismiss);
    this.validationEl.appendChild(header);

    if (report.issues.length > 0) {
      const list = document.createElement("div");
      list.className = "sidebar-validation-list";
      for (const issue of report.issues) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `sidebar-validation-item val-${issue.severity}`;
        const loc = issue.line ? `${issue.file}:${issue.line}` : issue.file;
        btn.textContent = `${loc} — ${issue.message}`;
        btn.title = `${issue.severity.toUpperCase()} (${issue.kind}): ${issue.message}`;
        btn.addEventListener("click", () => {
          const match = this.project?.files.find((f) => f.relativePath === issue.file);
          if (match) {
            this.callbacks.onOpenFile(match.path, issue.line ?? undefined);
          }
        });
        list.appendChild(btn);
      }
      this.validationEl.appendChild(list);
    }

    this.validationEl.classList.remove("hidden");
  }
}
