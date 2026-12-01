export interface QuickSwitcherItem {
  name: string;
  subtitle: string;
  path: string;
  isOpen: boolean;
}

export interface QuickSwitcherCallbacks {
  onSelect: (path: string) => void;
}

function fuzzyScore(query: string, candidate: string): { score: number; indices: number[] } | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { score: 0, indices: [] };
  }
  const target = candidate.toLowerCase();
  const indices: number[] = [];
  let qi = 0;
  let score = 0;
  let consecutive = 0;

  for (let ti = 0; ti < target.length && qi < q.length; ti++) {
    if (target[ti] === q[qi]) {
      indices.push(ti);
      consecutive += 1;
      const isBoundary = ti === 0 || target[ti - 1] === "/" || target[ti - 1] === "-" || target[ti - 1] === "_";
      score += 10 + consecutive * 5 + (isBoundary ? 8 : 0);
      qi++;
    } else {
      consecutive = 0;
      score -= 1;
    }
  }

  return qi === q.length ? { score, indices } : null;
}

/**
 * Fuzzy file quick switcher modal (Ctrl/Cmd+P).
 */
export class QuickSwitcher {
  private readonly backdrop: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly resultsEl: HTMLElement;
  private readonly callbacks: QuickSwitcherCallbacks;

  private allItems: QuickSwitcherItem[] = [];
  private filtered: Array<{ item: QuickSwitcherItem; indices: number[] }> = [];
  private selectedIndex = 0;

  constructor(callbacks: QuickSwitcherCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement("div");
    this.backdrop.className = "modal-backdrop hidden";
    this.backdrop.setAttribute("role", "dialog");
    this.backdrop.setAttribute("aria-modal", "true");
    this.backdrop.setAttribute("aria-label", "Quick file switcher");

    const dialog = document.createElement("div");
    dialog.className = "quick-switcher";

    this.input = document.createElement("input");
    this.input.type = "text";
    this.input.className = "quick-input";
    this.input.placeholder = "Type a filename or path to open…";

    this.resultsEl = document.createElement("div");
    this.resultsEl.className = "quick-results";
    this.resultsEl.setAttribute("role", "listbox");

    dialog.appendChild(this.input);
    dialog.appendChild(this.resultsEl);
    this.backdrop.appendChild(dialog);
    document.body.appendChild(this.backdrop);

    this.backdrop.addEventListener("mousedown", (e) => {
      if (e.target === this.backdrop) {
        this.close();
      }
    });

    this.input.addEventListener("input", () => {
      this.selectedIndex = 0;
      this.updateFilter();
    });

    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (this.filtered.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.filtered.length;
          this.renderResults();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (this.filtered.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.filtered.length) % this.filtered.length;
          this.renderResults();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = this.filtered[this.selectedIndex];
        if (chosen) {
          this.close();
          this.callbacks.onSelect(chosen.item.path);
        }
      }
    });
  }

  open(items: QuickSwitcherItem[]): void {
    this.allItems = items;
    this.input.value = "";
    this.selectedIndex = 0;
    this.updateFilter();
    this.backdrop.classList.remove("hidden");
    this.input.focus();
  }

  close(): void {
    this.backdrop.classList.add("hidden");
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains("hidden");
  }

  private updateFilter(): void {
    const query = this.input.value;
    const scored: Array<{ item: QuickSwitcherItem; score: number; indices: number[] }> = [];

    for (const item of this.allItems) {
      const match = fuzzyScore(query, item.subtitle);
      if (match) {
        scored.push({
          item,
          score: match.score + (item.isOpen ? 4 : 0),
          indices: match.indices,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.item.subtitle.localeCompare(b.item.subtitle));
    this.filtered = scored.slice(0, 80).map(({ item, indices }) => ({ item, indices }));
    if (this.selectedIndex >= this.filtered.length) {
      this.selectedIndex = 0;
    }
    this.renderResults();
  }

  private renderResults(): void {
    this.resultsEl.innerHTML = "";
    if (this.filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "quick-empty";
      empty.textContent = "No matching Markdown files.";
      this.resultsEl.appendChild(empty);
      return;
    }

    this.filtered.forEach((entry, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = idx === this.selectedIndex ? "quick-item active" : "quick-item";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(idx === this.selectedIndex));

      const left = document.createElement("div");
      left.className = "quick-item-text";

      const title = document.createElement("span");
      title.className = "quick-item-name";
      title.textContent = entry.item.name;

      const sub = document.createElement("span");
      sub.className = "quick-item-path";
      this.appendHighlighted(sub, entry.item.subtitle, entry.indices);

      left.appendChild(title);
      left.appendChild(sub);
      btn.appendChild(left);

      if (entry.item.isOpen) {
        const badge = document.createElement("span");
        badge.className = "quick-open-badge";
        badge.textContent = "Open";
        btn.appendChild(badge);
      }

      btn.addEventListener("click", () => {
        this.close();
        this.callbacks.onSelect(entry.item.path);
      });
      this.resultsEl.appendChild(btn);

      if (idx === this.selectedIndex) {
        btn.scrollIntoView({ block: "nearest" });
      }
    });
  }

  private appendHighlighted(target: HTMLElement, text: string, indices: number[]): void {
    if (indices.length === 0) {
      target.textContent = text;
      return;
    }
    const set = new Set(indices);
    for (let i = 0; i < text.length; i++) {
      if (set.has(i)) {
        const mark = document.createElement("mark");
        mark.textContent = text[i];
        target.appendChild(mark);
      } else {
        target.appendChild(document.createTextNode(text[i]));
      }
    }
  }
}
