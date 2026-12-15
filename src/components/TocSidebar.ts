import type { TocItem } from "../types";

export interface TocSidebarCallbacks {
  onSelectHeading: (item: TocItem) => void;
}

/**
 * Right-hand collapsible, resizable Table of Contents sidebar.
 */
export class TocSidebar {
  readonly element: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly callbacks: TocSidebarCallbacks;
  private items: TocItem[] = [];
  private activeId: string | null = null;

  constructor(callbacks: TocSidebarCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement("aside");
    this.element.className = "toc-sidebar";
    this.element.setAttribute("aria-label", "Table of Contents");

    const header = document.createElement("div");
    header.className = "sidebar-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "sidebar-title-wrap";

    const title = document.createElement("span");
    title.className = "sidebar-title";
    title.textContent = "Outline";

    this.countEl = document.createElement("span");
    this.countEl.className = "sidebar-count";
    this.countEl.textContent = "0";

    titleWrap.appendChild(title);
    titleWrap.appendChild(this.countEl);
    header.appendChild(titleWrap);

    this.listEl = document.createElement("nav");
    this.listEl.className = "toc-list";
    this.listEl.setAttribute("aria-label", "Document headings");

    this.element.appendChild(header);
    this.element.appendChild(this.listEl);
  }

  setItems(items: TocItem[]): void {
    this.items = items;
    this.countEl.textContent = String(items.length);
    this.render();
  }

  setActiveLine(line: number): void {
    let active: TocItem | null = null;
    for (const item of this.items) {
      if (item.line <= line) {
        active = item;
      } else {
        break;
      }
    }
    const nextId = active?.id ?? null;
    if (nextId !== this.activeId) {
      this.activeId = nextId;
      this.updateActiveHighlight();
    }
  }

  private render(): void {
    this.listEl.innerHTML = "";
    if (this.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "toc-empty";
      empty.textContent = "No headings in this document.";
      this.listEl.appendChild(empty);
      return;
    }

    const minLevel = Math.min(...this.items.map((i) => i.level));
    for (const item of this.items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toc-item";
      btn.dataset.headingId = item.id;
      btn.dataset.level = String(item.level);
      const depth = Math.min(Math.max(item.level - minLevel, 0), 4);
      btn.style.paddingLeft = `${10 + depth * 10}px`;
      btn.textContent = item.text || `Heading (H${item.level})`;
      btn.title = `H${item.level}: ${item.text} (line ${item.line})`;
      if (item.id === this.activeId) {
        btn.classList.add("active");
      }
      btn.addEventListener("click", () => {
        this.activeId = item.id;
        this.updateActiveHighlight();
        this.callbacks.onSelectHeading(item);
      });
      this.listEl.appendChild(btn);
    }
  }

  private updateActiveHighlight(): void {
    const buttons = this.listEl.querySelectorAll<HTMLButtonElement>(".toc-item");
    for (const btn of buttons) {
      const isActive = btn.dataset.headingId === this.activeId;
      btn.classList.toggle("active", isActive);
      if (isActive && typeof btn.scrollIntoView === "function") {
        btn.scrollIntoView({ block: "nearest" });
      }
    }
  }
}
