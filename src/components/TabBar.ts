import type { TabDocument } from "../types";

export interface TabBarCallbacks {
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
}

/**
 * Clean PdfCraft/Fluent-inspired tab strip with rounded active tab and inline new-tab trigger.
 */
export class TabBar {
  readonly element: HTMLElement;
  private readonly callbacks: TabBarCallbacks;

  constructor(callbacks: TabBarCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement("div");
    this.element.className = "tabbar";
    this.element.setAttribute("role", "tablist");
    this.element.setAttribute("aria-label", "Open documents");
  }

  render(tabs: TabDocument[], activeTabId: string | null): void {
    this.element.innerHTML = "";

    for (const tab of tabs) {
      const isActive = tab.id === activeTabId;
      const item = document.createElement("div");
      item.className = isActive ? "tab-item active" : "tab-item";
      item.setAttribute("role", "tab");
      item.setAttribute("aria-selected", String(isActive));
      item.tabIndex = isActive ? 0 : -1;
      item.title = tab.path ?? (tab.isSample ? "Bundled sample.md" : tab.name);

      item.addEventListener("click", () => this.callbacks.onSelectTab(tab.id));
      item.addEventListener("auxclick", (e) => {
        if (e.button === 1) {
          e.preventDefault();
          this.callbacks.onCloseTab(tab.id);
        }
      });

      const icon = document.createElement("span");
      icon.className = "tab-file-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML =
        '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4.5 2h4.6L12 4.9V13a1 1 0 0 1-1 1h-6.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M9 2v3h3"/></svg>';
      item.appendChild(icon);

      if (tab.externalChange) {
        const ext = document.createElement("span");
        ext.className = "tab-ext-badge";
        ext.textContent = "↻";
        ext.title = tab.externalChange === "removed" ? "Removed on disk" : "Changed externally on disk";
        item.appendChild(ext);
      }

      const label = document.createElement("span");
      label.className = "tab-label";
      label.textContent = tab.name;
      item.appendChild(label);

      if (tab.isDirty) {
        const dot = document.createElement("span");
        dot.className = "tab-dirty-dot";
        dot.textContent = "●";
        dot.title = "Unsaved changes";
        item.appendChild(dot);
      }

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "tab-close";
      closeBtn.textContent = "×";
      closeBtn.title = `Close ${tab.name} (Ctrl+W)`;
      closeBtn.setAttribute("aria-label", `Close ${tab.name}`);
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.callbacks.onCloseTab(tab.id);
      });
      item.appendChild(closeBtn);

      this.element.appendChild(item);

      if (isActive) {
        item.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "tab-add-btn";
    addBtn.textContent = "+";
    addBtn.title = "New tab (Ctrl+N)";
    addBtn.setAttribute("aria-label", "New tab");
    addBtn.addEventListener("click", () => this.callbacks.onNewTab());
    this.element.appendChild(addBtn);
  }
}
