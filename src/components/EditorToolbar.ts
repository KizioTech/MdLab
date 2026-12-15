import type { BlockAlignment } from "../utils/alignment";

export interface EditorToolbarActions {
  onHeading: (level: 1 | 2 | 3) => void;
  onBold: () => void;
  onItalic: () => void;
  onInlineCode: () => void;
  onBulletList: () => void;
  onOrderedList: () => void;
  onTaskList: () => void;
  onQuote: () => void;
  onAlign: (align: BlockAlignment | "none") => void;
  onAlignFigure: () => void;
  onCodeBlock: () => void;
  onTable: () => void;
  onEditTable: () => void;
  onLink: () => void;
  onImage: () => void;
  onMath: () => void;
  onFind: () => void;
}

function ribbonIcon(paths: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.innerHTML = paths;
  return svg;
}

/**
 * Grouped WordCraft-style rounded formatting ribbon for Code and Split views.
 */
export class EditorToolbar {
  readonly element: HTMLElement;
  private readonly card: HTMLElement;

  constructor(actions: EditorToolbarActions) {
    this.element = document.createElement("div");
    this.element.className = "editor-toolbar-wrap";

    this.card = document.createElement("div");
    this.card.className = "editor-toolbar-card";
    this.card.setAttribute("role", "toolbar");
    this.card.setAttribute("aria-label", "Markdown formatting");

    // Headings group
    const hGroup = this.createGroup();
    hGroup.appendChild(this.textBtn("H1", "Heading 1", () => actions.onHeading(1)));
    hGroup.appendChild(this.textBtn("H2", "Heading 2", () => actions.onHeading(2)));
    hGroup.appendChild(this.textBtn("H3", "Heading 3", () => actions.onHeading(3)));
    this.card.appendChild(hGroup);
    this.addSep();

    // Font/inline style group
    const fontGroup = this.createGroup();
    fontGroup.appendChild(this.textBtn("B", "Bold", actions.onBold, "fmt-bold"));
    fontGroup.appendChild(this.textBtn("I", "Italic", actions.onItalic, "fmt-italic"));
    fontGroup.appendChild(
      this.iconBtn(
        '<path d="M6.5 5 3 9l3.5 4M11.5 5 15 9l-3.5 4"/>',
        "Inline code",
        actions.onInlineCode,
      ),
    );
    this.card.appendChild(fontGroup);
    this.addSep();

    // Paragraph group
    const paraGroup = this.createGroup();
    paraGroup.appendChild(
      this.iconBtn(
        '<circle cx="4" cy="5" r="1"/><path d="M7.5 5h7.5"/><circle cx="4" cy="9" r="1"/><path d="M7.5 9h7.5"/><circle cx="4" cy="13" r="1"/><path d="M7.5 13h7.5"/>',
        "Bullet list",
        actions.onBulletList,
      ),
    );
    paraGroup.appendChild(
      this.iconBtn(
        '<path d="M3.5 4.5h1v3M7.5 5h7.5M3.5 9h1.5l-1.5 2h1.5M7.5 9h7.5M3.5 13h1.5v2h-1.5M7.5 13h7.5"/>',
        "Numbered list",
        actions.onOrderedList,
      ),
    );
    paraGroup.appendChild(
      this.iconBtn(
        '<rect x="3" y="3.5" width="4" height="4" rx="1"/><path d="m4 5.5.8.8 1.5-1.5M9 5.5h6M3 10.5h4v4H3zM9 12.5h6"/>',
        "Task list",
        actions.onTaskList,
      ),
    );
    paraGroup.appendChild(
      this.iconBtn(
        '<path d="M4 5v8M8 6h7M8 9.5h5.5M8 13h6.5"/>',
        "Blockquote",
        actions.onQuote,
      ),
    );
    paraGroup.appendChild(this.createAlignDropdown(actions));
    this.card.appendChild(paraGroup);
    this.addSep();

    // Insert group
    const insertGroup = this.createGroup();
    insertGroup.appendChild(
      this.iconLabelBtn(
        '<rect x="2.5" y="3.5" width="13" height="11" rx="2"/><path d="m6.5 7-2 2 2 2M11.5 7l2 2-2 2"/>',
        "Code",
        "Fenced code block",
        actions.onCodeBlock,
      ),
    );
    insertGroup.appendChild(
      this.iconLabelBtn(
        '<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><path d="M2.5 7.5h13M2.5 11h13M7 3.5v11M11.5 3.5v11"/>',
        "Table",
        "Insert GFM table",
        actions.onTable,
      ),
    );
    insertGroup.appendChild(
      this.iconLabelBtn(
        '<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><path d="M2.5 7.5h13M2.5 11h13M7 3.5v11M11.5 3.5v11"/><path d="m8.5 9.5-1 1.2 1 1.2M12 9.5l1 1.2-1 1.2"/>',
        "Edit table",
        "Edit the table at the cursor",
        actions.onEditTable,
      ),
    );
    insertGroup.appendChild(
      this.iconLabelBtn(
        '<path d="M7.5 10.5 10.5 7.5M6.5 12.5l-1.5 1.5a2.5 2.5 0 0 1-3.5-3.5L3 9M11.5 5.5 13 4a2.5 2.5 0 0 1 3.5 3.5L15 9"/>',
        "Link",
        "Insert link",
        actions.onLink,
      ),
    );
    insertGroup.appendChild(
      this.iconLabelBtn(
        '<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><circle cx="6.2" cy="6.8" r="1.1"/><path d="m3.5 13 3.5-3.5 2.5 2.5 2-2 3 3"/>',
        "Image",
        "Insert image",
        actions.onImage,
      ),
    );
    insertGroup.appendChild(
      this.iconLabelBtn(
        '<path d="M13.5 4.5H5l4.2 4.5L5 13.5h8.5"/>',
        "Math",
        "Insert LaTeX math ($...$ / $$...$$)",
        actions.onMath,
      ),
    );
    this.card.appendChild(insertGroup);
    this.addSep();

    // Find group
    const findGroup = this.createGroup();
    findGroup.appendChild(
      this.iconLabelBtn(
        '<circle cx="7.5" cy="7.5" r="4.5"/><path d="m11 11 4 4"/>',
        "Find",
        "Find & Replace (Ctrl+F / Ctrl+H)",
        actions.onFind,
      ),
    );
    this.card.appendChild(findGroup);

    this.element.appendChild(this.card);
  }

  private createAlignDropdown(actions: EditorToolbarActions): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "fmt-dropdown";

    const trigger = this.iconLabelBtn(
      '<path d="M3 4.5h12M5.5 8h7M3 11.5h12M5.5 15h7"/>',
      "Align ▾",
      "Align text, images, or captions",
      () => {
        const isOpen = !menu.classList.contains("hidden");
        menu.classList.toggle("hidden", isOpen);
        trigger.setAttribute("aria-expanded", String(!isOpen));
      },
    );
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");

    const menu = document.createElement("div");
    menu.className = "fmt-menu hidden";
    menu.setAttribute("role", "menu");

    const addOption = (label: string, icon: string, onSelect: () => void): void => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "fmt-menu-item";
      item.setAttribute("role", "menuitem");
      item.appendChild(ribbonIcon(icon));
      const span = document.createElement("span");
      span.textContent = label;
      item.appendChild(span);
      item.addEventListener("click", () => {
        menu.classList.add("hidden");
        trigger.setAttribute("aria-expanded", "false");
        onSelect();
      });
      menu.appendChild(item);
    };

    addOption("Align Left", '<path d="M3 4.5h12M3 8h8M3 11.5h12M3 15h8"/>', () =>
      actions.onAlign("left"),
    );
    addOption("Align Center", '<path d="M3 4.5h12M5 8h8M3 11.5h12M5 15h8"/>', () =>
      actions.onAlign("center"),
    );
    addOption("Align Right", '<path d="M3 4.5h12M7 8h8M3 11.5h12M7 15h8"/>', () =>
      actions.onAlign("right"),
    );
    addOption("Justify", '<path d="M3 4.5h12M3 8h12M3 11.5h12M3 15h12"/>', () =>
      actions.onAlign("justify"),
    );

    const div = document.createElement("div");
    div.className = "fmt-menu-divider";
    menu.appendChild(div);

    addOption(
      "Centered Image + Caption",
      '<rect x="3" y="3.5" width="12" height="8" rx="1.5"/><path d="M5 14.5h8"/>',
      () => actions.onAlignFigure(),
    );
    addOption(
      "Clear Alignment",
      '<path d="M4 4l10 10M14 4L4 14"/>',
      () => actions.onAlign("none"),
    );

    document.addEventListener("click", (e) => {
      if (!wrap.contains(e.target as Node)) {
        menu.classList.add("hidden");
        trigger.setAttribute("aria-expanded", "false");
      }
    });

    wrap.append(trigger, menu);
    return wrap;
  }

  private createGroup(): HTMLElement {
    const g = document.createElement("div");
    g.className = "ribbon-group";
    return g;
  }

  private addSep(): void {
    const sep = document.createElement("span");
    sep.className = "fmt-sep";
    sep.setAttribute("aria-hidden", "true");
    this.card.appendChild(sep);
  }

  private textBtn(label: string, title: string, onClick: () => void, extraClass?: string): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = extraClass ? `fmt-btn ${extraClass}` : "fmt-btn";
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener("click", onClick);
    return btn;
  }

  private iconBtn(svgPath: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fmt-btn fmt-icon-only";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.appendChild(ribbonIcon(svgPath));
    btn.addEventListener("click", onClick);
    return btn;
  }

  private iconLabelBtn(svgPath: string, label: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fmt-btn fmt-icon-label";
    btn.title = title;
    btn.appendChild(ribbonIcon(svgPath));
    const span = document.createElement("span");
    span.textContent = label;
    btn.appendChild(span);
    btn.addEventListener("click", onClick);
    return btn;
  }

  setVisible(visible: boolean): void {
    this.element.classList.toggle("hidden", !visible);
  }
}
