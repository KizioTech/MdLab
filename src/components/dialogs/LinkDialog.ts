import { ModalShell, dialogButton } from "../ModalShell";
import type { TocItem } from "../../types";
import { relativePathFrom, resolveRelativePath } from "../../utils/markdownPaths";

export interface LinkTargetFile {
  path: string;
  relativePath: string;
  name: string;
}

export interface LinkDialogContext {
  selectionText: string;
  currentDir: string | null;
  projectFiles: LinkTargetFile[];
  headings: TocItem[];
}

type LinkTab = "web" | "file" | "heading";

/**
 * Link builder with web, project-file, and in-document heading targets.
 */
export class LinkDialog {
  private readonly shell: ModalShell;
  private readonly tabButtons = new Map<LinkTab, HTMLButtonElement>();
  private readonly panels = new Map<LinkTab, HTMLElement>();
  private readonly textInput: HTMLInputElement;
  private readonly urlInput: HTMLInputElement;
  private readonly titleInput: HTMLInputElement;
  private readonly hint: HTMLElement;
  private readonly preview: HTMLElement;
  private readonly fileSearch: HTMLInputElement;
  private readonly fileList: HTMLElement;
  private readonly headingList: HTMLElement;
  private context: LinkDialogContext = {
    selectionText: "",
    currentDir: null,
    projectFiles: [],
    headings: [],
  };
  private activeTab: LinkTab = "web";
  private onInsert: ((markdown: string) => void) | null = null;

  constructor() {
    this.shell = new ModalShell({ ariaLabel: "Insert link", className: "insert-dialog" });

    const tabs = document.createElement("div");
    tabs.className = "dialog-tabs";
    const tabDefs: Array<{ id: LinkTab; label: string }> = [
      { id: "web", label: "Web URL" },
      { id: "file", label: "File in project" },
      { id: "heading", label: "Heading in document" },
    ];
    for (const def of tabDefs) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dialog-tab";
      button.textContent = def.label;
      button.addEventListener("click", () => this.switchTab(def.id));
      this.tabButtons.set(def.id, button);
      tabs.appendChild(button);
    }

    const fields = document.createElement("div");
    fields.className = "dialog-field-grid";

    const textField = document.createElement("label");
    textField.className = "settings-field";
    textField.innerHTML = "<span>Link text</span>";
    this.textInput = document.createElement("input");
    this.textInput.className = "settings-input";
    this.textInput.placeholder = "Read the guide";
    this.textInput.addEventListener("input", () => this.updatePreview());
    textField.appendChild(this.textInput);

    const urlField = document.createElement("label");
    urlField.className = "settings-field";
    urlField.innerHTML = "<span>URL</span>";
    this.urlInput = document.createElement("input");
    this.urlInput.className = "settings-input";
    this.urlInput.placeholder = "https://example.com";
    this.urlInput.addEventListener("input", () => this.updatePreview());
    urlField.appendChild(this.urlInput);

    const titleField = document.createElement("label");
    titleField.className = "settings-field";
    titleField.innerHTML = "<span>Title (optional)</span>";
    this.titleInput = document.createElement("input");
    this.titleInput.className = "settings-input";
    this.titleInput.placeholder = "Shown as a tooltip";
    this.titleInput.addEventListener("input", () => this.updatePreview());
    titleField.appendChild(this.titleInput);

    fields.append(textField, urlField, titleField);

    const webPanel = document.createElement("div");
    webPanel.className = "dialog-tab-panel";
    const webHint = document.createElement("p");
    webHint.className = "settings-hint";
    webHint.textContent =
      "Use a full https:// address. Relative paths and mailto: links are also supported.";
    webPanel.appendChild(webHint);
    this.panels.set("web", webPanel);

    const filePanel = document.createElement("div");
    filePanel.className = "dialog-tab-panel";
    this.fileSearch = document.createElement("input");
    this.fileSearch.className = "settings-input";
    this.fileSearch.placeholder = "Filter project files…";
    this.fileSearch.addEventListener("input", () => this.renderFileList());
    this.fileList = document.createElement("div");
    this.fileList.className = "dialog-pick-list";
    filePanel.append(this.fileSearch, this.fileList);
    this.panels.set("file", filePanel);

    const headingPanel = document.createElement("div");
    headingPanel.className = "dialog-tab-panel";
    this.headingList = document.createElement("div");
    this.headingList.className = "dialog-pick-list";
    headingPanel.appendChild(this.headingList);
    this.panels.set("heading", headingPanel);

    this.hint = document.createElement("div");
    this.hint.className = "dialog-validation";

    const previewLabel = document.createElement("div");
    previewLabel.className = "table-preview-label";
    previewLabel.textContent = "Markdown preview";
    this.preview = document.createElement("pre");
    this.preview.className = "table-md-preview";

    const cancel = dialogButton("Cancel");
    cancel.addEventListener("click", () => this.shell.close());
    const insert = dialogButton("Insert", "primary");
    insert.addEventListener("click", () => this.submit());

    this.shell.footer.append(cancel, insert);
    this.shell.body.append(
      tabs,
      fields,
      ...this.panels.values(),
      this.hint,
      previewLabel,
      this.preview,
    );

    this.shell.backdrop.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        const target = event.target as HTMLElement | null;
        if (target?.tagName === "INPUT") {
          event.preventDefault();
          this.submit();
        }
      }
    });
  }

  open(context: LinkDialogContext, onInsert: (markdown: string) => void): void {
    this.context = context;
    this.onInsert = onInsert;
    this.textInput.value = context.selectionText;
    this.urlInput.value = "";
    this.titleInput.value = "";
    this.fileSearch.value = "";
    this.activeTab = "web";
    this.renderFileList();
    this.renderHeadingList();
    this.switchTab("web");
    this.updatePreview();
    this.shell.open();
    if (context.selectionText.trim()) {
      this.urlInput.focus();
    } else {
      this.textInput.focus();
    }
  }

  private switchTab(tab: LinkTab): void {
    this.activeTab = tab;
    for (const [id, button] of this.tabButtons) {
      button.classList.toggle("active", id === tab);
    }
    for (const [id, panel] of this.panels) {
      panel.classList.toggle("hidden", id !== tab);
    }
    this.urlInput.placeholder =
      tab === "web"
        ? "https://example.com"
        : tab === "file"
          ? "notes/guide.md"
          : "#heading-slug";
    this.updatePreview();
    if (tab === "file") {
      this.fileSearch.focus({ preventScroll: true });
      this.panels.get("file")?.scrollIntoView({ block: "nearest" });
    } else if (tab === "heading") {
      this.panels.get("heading")?.scrollIntoView({ block: "nearest" });
    }
  }

  private renderFileList(): void {
    this.fileList.replaceChildren();
    const query = this.fileSearch.value.trim().toLowerCase();
    const files = this.context.projectFiles.filter((file) =>
      file.relativePath.toLowerCase().includes(query),
    );

    if (files.length === 0) {
      const empty = document.createElement("div");
      empty.className = "dialog-empty";
      empty.textContent = this.context.projectFiles.length
        ? "No matching files."
        : "Open a project folder to link project files.";
      this.fileList.appendChild(empty);
      return;
    }

    for (const file of files.slice(0, 200)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dialog-pick-item";
      button.textContent = file.relativePath;
      button.addEventListener("click", () => {
        const relative = this.context.currentDir
          ? relativePathFrom(this.context.currentDir, file.path)
          : file.relativePath;
        this.urlInput.value = relative.replace(/\\/g, "/");
        if (!this.textInput.value.trim()) {
          this.textInput.value = file.name.replace(/\.(md|markdown|mdx)$/i, "");
        }
        this.updatePreview();
      });
      this.fileList.appendChild(button);
    }
  }

  private renderHeadingList(): void {
    this.headingList.replaceChildren();
    if (this.context.headings.length === 0) {
      const empty = document.createElement("div");
      empty.className = "dialog-empty";
      empty.textContent = "This document has no headings yet.";
      this.headingList.appendChild(empty);
      return;
    }
    for (const heading of this.context.headings) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dialog-pick-item";
      button.style.paddingLeft = `${8 + (heading.level - 1) * 12}px`;
      button.textContent = heading.text;
      button.addEventListener("click", () => {
        this.urlInput.value = `#${heading.id}`;
        if (!this.textInput.value.trim()) {
          this.textInput.value = heading.text;
        }
        this.updatePreview();
      });
      this.headingList.appendChild(button);
    }
  }

  private updatePreview(): void {
    const url = this.urlInput.value.trim();
    const text = this.textInput.value.trim() || url || "link text";
    const title = this.titleInput.value.trim();
    const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
    this.preview.textContent = `[${text.replace(/]/g, "\\]")}](${url || "https://example.com"}${titlePart})`;

    let hint = "";
    if (!url) {
      hint = "Choose a target or enter a URL.";
    } else if (url.startsWith("#")) {
      const slug = url.slice(1).trim();
      const exists = this.context.headings.some((heading) => heading.id === slug);
      hint = exists
        ? "Heading anchor found in this document."
        : "Heading anchor does not match any heading in the current outline.";
    } else if (/^(?:https?:|mailto:)/i.test(url)) {
      hint = "";
    } else if (this.activeTab === "web") {
      hint = "This does not look like a full URL; it will be treated as a relative path.";
    } else if (this.activeTab === "file") {
      if (!this.context.projectFiles.length) {
        hint = "No project is open.";
      } else {
        const [filePart] = url.split("#");
        const normTarget = filePart
          ? (this.context.currentDir
              ? resolveRelativePath(this.context.currentDir, filePart)
              : filePart
            )
              .replace(/[\\/]+/g, "/")
              .toLowerCase()
          : "";
        const found =
          normTarget !== "" &&
          this.context.projectFiles.some(
            (file) =>
              file.path.replace(/[\\/]+/g, "/").toLowerCase() === normTarget ||
              file.relativePath.replace(/[\\/]+/g, "/").toLowerCase() ===
                filePart.replace(/^\.\//, "").toLowerCase(),
          );
        hint = found
          ? "Local file exists in project."
          : "Local file was not found in the open project.";
      }
    }
    this.hint.textContent = hint;
    this.hint.classList.toggle("hidden", hint === "");
  }

  private submit(): void {
    const url = this.urlInput.value.trim();
    if (!url) {
      this.urlInput.focus();
      return;
    }
    const text = this.textInput.value.trim() || url;
    const title = this.titleInput.value.trim();
    const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
    const markdown = `[${text.replace(/]/g, "\\]")}](${url}${titlePart})`;
    const callback = this.onInsert;
    this.shell.close();
    callback?.(markdown);
  }
}
