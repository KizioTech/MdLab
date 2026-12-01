import type { DashboardCard } from "../types";

export interface DashboardCallbacks {
  onOpenCard: (path: string) => void;
  onOpenFolder: () => void;
  onOpenRecentProject: (path: string) => void;
  onExitDashboard: () => void;
}

function formatEditedTime(ms: number | null): string {
  if (!ms) {
    return "Unknown date";
  }
  const date = new Date(ms);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Dashboard layout view showing a searchable grid of project Markdown cards
 * with title, last-edited timestamp, word count, and excerpt.
 */
export class DashboardView {
  readonly element: HTMLElement;
  private readonly callbacks: DashboardCallbacks;
  private readonly headingEl: HTMLElement;
  private readonly statsEl: HTMLElement;
  private readonly filterInput: HTMLInputElement;
  private readonly gridEl: HTMLElement;

  private cards: DashboardCard[] = [];
  private recentProjects: string[] = [];
  private projectName: string | null = null;

  constructor(callbacks: DashboardCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement("section");
    this.element.className = "dashboard-view hidden";
    this.element.setAttribute("aria-label", "Project dashboard");

    const inner = document.createElement("div");
    inner.className = "dashboard-inner";

    const header = document.createElement("div");
    header.className = "dashboard-header";

    const titleCol = document.createElement("div");
    this.headingEl = document.createElement("h1");
    this.headingEl.className = "dashboard-title";
    this.headingEl.textContent = "Project Dashboard";
    this.statsEl = document.createElement("div");
    this.statsEl.className = "dashboard-stats";
    titleCol.appendChild(this.headingEl);
    titleCol.appendChild(this.statsEl);

    const actions = document.createElement("div");
    actions.className = "dashboard-actions";

    this.filterInput = document.createElement("input");
    this.filterInput.type = "search";
    this.filterInput.className = "dashboard-filter";
    this.filterInput.placeholder = "Filter notes…";
    this.filterInput.addEventListener("input", () => this.renderCards());

    const openFolderBtn = document.createElement("button");
    openFolderBtn.type = "button";
    openFolderBtn.className = "tb-btn";
    openFolderBtn.textContent = "Open Folder…";
    openFolderBtn.addEventListener("click", callbacks.onOpenFolder);

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "tb-btn primary-btn";
    backBtn.textContent = "Back to Editor";
    backBtn.addEventListener("click", callbacks.onExitDashboard);

    actions.appendChild(this.filterInput);
    actions.appendChild(openFolderBtn);
    actions.appendChild(backBtn);

    header.appendChild(titleCol);
    header.appendChild(actions);

    this.gridEl = document.createElement("div");
    this.gridEl.className = "dashboard-grid";

    inner.appendChild(header);
    inner.appendChild(this.gridEl);
    this.element.appendChild(inner);
  }

  setData(projectName: string | null, cards: DashboardCard[], recentProjects: string[]): void {
    this.projectName = projectName;
    this.cards = cards;
    this.recentProjects = recentProjects;
    this.filterInput.value = "";
    this.renderCards();
  }

  setVisible(visible: boolean): void {
    this.element.classList.toggle("hidden", !visible);
  }

  private renderCards(): void {
    this.gridEl.innerHTML = "";
    const query = this.filterInput.value.trim().toLowerCase();

    if (!this.projectName) {
      this.headingEl.textContent = "Workspace Dashboard";
      this.statsEl.textContent =
        this.recentProjects.length > 0
          ? `${this.recentProjects.length} recent project(s)`
          : "Open a project folder to inspect all notes at a glance.";

      if (this.recentProjects.length === 0) {
        const empty = document.createElement("div");
        empty.className = "dashboard-empty";
        empty.textContent = "No project folder open yet. Click “Open Folder…” to start.";
        this.gridEl.appendChild(empty);
        return;
      }

      for (const proj of this.recentProjects) {
        const name = proj.split(/[\\/]/).filter(Boolean).pop() ?? proj;
        if (query && !name.toLowerCase().includes(query) && !proj.toLowerCase().includes(query)) {
          continue;
        }
        const card = document.createElement("button");
        card.type = "button";
        card.className = "dashboard-card";
        card.innerHTML = "";

        const titleEl = document.createElement("div");
        titleEl.className = "dash-card-title";
        titleEl.textContent = name;

        const pathEl = document.createElement("div");
        pathEl.className = "dash-card-path";
        pathEl.textContent = proj;

        const meta = document.createElement("div");
        meta.className = "dash-card-meta";
        meta.innerHTML = "<span>Recent Project</span><span>Open →</span>";

        card.appendChild(titleEl);
        card.appendChild(pathEl);
        card.appendChild(meta);
        card.addEventListener("click", () => this.callbacks.onOpenRecentProject(proj));
        this.gridEl.appendChild(card);
      }
      return;
    }

    const filtered = query
      ? this.cards.filter(
          (c) =>
            c.title.toLowerCase().includes(query) ||
            c.relativePath.toLowerCase().includes(query) ||
            c.excerpt.toLowerCase().includes(query),
        )
      : this.cards;

    const totalWords = this.cards.reduce((sum, c) => sum + c.wordCount, 0);
    this.headingEl.textContent = `${this.projectName} — Dashboard`;
    this.statsEl.textContent = `${this.cards.length} notes · ${totalWords.toLocaleString()} total words`;

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "dashboard-empty";
      empty.textContent = "No notes match the current filter.";
      this.gridEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "dashboard-card";

      const titleEl = document.createElement("div");
      titleEl.className = "dash-card-title";
      titleEl.textContent = item.title;

      const pathEl = document.createElement("div");
      pathEl.className = "dash-card-path";
      pathEl.textContent = item.relativePath;

      const excerptEl = document.createElement("p");
      excerptEl.className = "dash-card-excerpt";
      excerptEl.textContent = item.excerpt || "No preview text yet.";

      const meta = document.createElement("div");
      meta.className = "dash-card-meta";

      const dateSpan = document.createElement("span");
      dateSpan.textContent = formatEditedTime(item.modifiedMs);

      const wordsSpan = document.createElement("span");
      wordsSpan.className = "dash-word-badge";
      wordsSpan.textContent = `${item.wordCount.toLocaleString()} words`;

      meta.appendChild(dateSpan);
      meta.appendChild(wordsSpan);

      card.appendChild(titleEl);
      card.appendChild(pathEl);
      card.appendChild(excerptEl);
      card.appendChild(meta);

      card.addEventListener("click", () => this.callbacks.onOpenCard(item.path));
      this.gridEl.appendChild(card);
    }
  }
}
