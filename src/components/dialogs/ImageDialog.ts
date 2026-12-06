import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { ModalShell, dialogButton } from "../ModalShell";
import { classifyImageSource, toLocalImagePath } from "../../utils/markdownPaths";

export interface ImageDialogContext {
  selectionText: string;
  projectRoot: string | null;
  currentDir: string | null;
}

export interface ImageDialogCallbacks {
  copyIntoProject: (absolutePath: string) => Promise<string | null>;
  allowAssetDir?: (dirPath: string) => void;
}

type ImageTab = "local" | "url";

/**
 * Image picker for local files and remote URLs, with alt text, optional title
 * and width, project asset copying, and a live thumbnail.
 */
export class ImageDialog {
  private readonly shell: ModalShell;
  private readonly localPanel: HTMLElement;
  private readonly urlPanel: HTMLElement;
  private readonly tabButtons = new Map<ImageTab, HTMLButtonElement>();
  private readonly localPathInput: HTMLInputElement;
  private readonly urlInput: HTMLInputElement;
  private readonly altInput: HTMLInputElement;
  private readonly titleInput: HTMLInputElement;
  private readonly widthInput: HTMLInputElement;
  private readonly copyCheckbox: HTMLInputElement;
  private readonly thumbnail: HTMLImageElement;
  private readonly thumbnailHint: HTMLElement;
  private readonly validationEl: HTMLElement;
  private readonly preview: HTMLElement;
  private readonly callbacks: ImageDialogCallbacks;
  private currentDir: string | null = null;
  private activeTab: ImageTab = "local";
  private onInsert: ((markdown: string) => void) | null = null;
  private busy = false;

  constructor(callbacks: ImageDialogCallbacks) {
    this.callbacks = callbacks;
    this.shell = new ModalShell({ ariaLabel: "Insert image", className: "insert-dialog" });

    const tabs = document.createElement("div");
    tabs.className = "dialog-tabs";
    for (const def of [
      { id: "local" as const, label: "Local file" },
      { id: "url" as const, label: "Image URL" },
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dialog-tab";
      button.textContent = def.label;
      button.addEventListener("click", () => this.switchTab(def.id));
      this.tabButtons.set(def.id, button);
      tabs.appendChild(button);
    }

    this.localPanel = document.createElement("div");
    this.localPanel.className = "dialog-tab-panel";
    const pickRow = document.createElement("div");
    pickRow.className = "dialog-pick-row";
    this.localPathInput = document.createElement("input");
    this.localPathInput.className = "settings-input";
    this.localPathInput.placeholder = "No image selected";
    this.localPathInput.readOnly = true;
    const choose = dialogButton("Choose image…");
    choose.addEventListener("click", () => void this.chooseLocalImage());
    pickRow.append(this.localPathInput, choose);

    this.copyCheckbox = document.createElement("input");
    this.copyCheckbox.type = "checkbox";
    const copyLabel = document.createElement("label");
    copyLabel.className = "table-check-field";
    copyLabel.append(this.copyCheckbox, document.createTextNode(" Copy into project assets/ folder"));
    const copyHint = document.createElement("div");
    copyHint.className = "settings-hint";
    copyHint.textContent =
      "Copied images use a portable relative path. Without a project, the absolute path is inserted.";
    this.localPanel.append(pickRow, copyLabel, copyHint);

    this.urlPanel = document.createElement("div");
    this.urlPanel.className = "dialog-tab-panel";
    this.urlInput = document.createElement("input");
    this.urlInput.className = "settings-input";
    this.urlInput.placeholder = "https://example.com/image.png";
    this.urlInput.addEventListener("input", () => {
      this.updateThumbnail();
      this.updatePreview();
    });
    this.urlPanel.appendChild(this.urlInput);

    const fields = document.createElement("div");
    fields.className = "dialog-field-grid";
    this.altInput = this.field(
      fields,
      "Alt text (required for accessibility)",
      "Describe what the image shows",
    );
    this.titleInput = this.field(fields, "Title (optional)", "Shown as a tooltip");
    this.widthInput = document.createElement("input");
    this.widthInput.type = "number";
    this.widthInput.min = "16";
    this.widthInput.max = "2400";
    this.widthInput.className = "settings-input";
    this.widthInput.placeholder = "Auto";
    this.widthInput.addEventListener("input", () => this.updatePreview());
    const widthLabel = document.createElement("label");
    widthLabel.className = "settings-field";
    widthLabel.innerHTML = "<span>Width in pixels (optional)</span>";
    widthLabel.appendChild(this.widthInput);
    fields.appendChild(widthLabel);

    this.altInput.addEventListener("input", () => {
      this.updateThumbnailFallback();
      this.updatePreview();
    });
    this.titleInput.addEventListener("input", () => this.updatePreview());

    const thumbWrap = document.createElement("div");
    thumbWrap.className = "image-thumb-wrap";
    this.thumbnail = document.createElement("img");
    this.thumbnail.alt = "";
    this.thumbnail.className = "image-thumb";
    this.thumbnail.hidden = true;
    this.thumbnail.addEventListener("error", () => {
      this.thumbnail.hidden = true;
      this.updateThumbnailFallback(true);
    });
    this.thumbnailHint = document.createElement("div");
    this.thumbnailHint.className = "settings-hint";
    this.thumbnailHint.textContent = "Choose an image to preview it.";
    thumbWrap.append(this.thumbnail, this.thumbnailHint);

    this.validationEl = document.createElement("div");
    this.validationEl.className = "dialog-validation hidden";

    const previewLabel = document.createElement("div");
    previewLabel.className = "table-preview-label";
    previewLabel.textContent = "Markdown preview";
    this.preview = document.createElement("pre");
    this.preview.className = "table-md-preview";

    const cancel = dialogButton("Cancel");
    cancel.addEventListener("click", () => this.shell.close());
    const insert = dialogButton("Insert", "primary");
    insert.addEventListener("click", () => void this.submit());

    this.shell.footer.append(cancel, insert);
    this.shell.body.append(
      tabs,
      this.localPanel,
      this.urlPanel,
      fields,
      thumbWrap,
      this.validationEl,
      previewLabel,
      this.preview,
    );

    this.shell.backdrop.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        const target = event.target as HTMLElement | null;
        if (target?.tagName === "INPUT") {
          event.preventDefault();
          void this.submit();
        }
      }
    });
  }

  private field(parent: HTMLElement, label: string, placeholder: string): HTMLInputElement {
    const wrap = document.createElement("label");
    wrap.className = "settings-field";
    const span = document.createElement("span");
    span.textContent = label;
    const input = document.createElement("input");
    input.className = "settings-input";
    input.placeholder = placeholder;
    wrap.append(span, input);
    parent.appendChild(wrap);
    return input;
  }

  open(context: ImageDialogContext, onInsert: (markdown: string) => void): void {
    this.onInsert = onInsert;
    this.currentDir = context.currentDir;
    this.localPathInput.value = "";
    this.urlInput.value = "";
    this.altInput.value = context.selectionText.trim();
    this.titleInput.value = "";
    this.widthInput.value = "";
    this.copyCheckbox.checked = context.projectRoot !== null;
    this.copyCheckbox.disabled = context.projectRoot === null;
    this.thumbnail.hidden = true;
    this.thumbnailHint.textContent = "Choose an image to preview it.";
    this.validationEl.classList.add("hidden");
    this.validationEl.textContent = "";
    this.switchTab("local");
    this.updatePreview();
    this.shell.open();
  }

  private switchTab(tab: ImageTab): void {
    this.activeTab = tab;
    for (const [id, button] of this.tabButtons) {
      button.classList.toggle("active", id === tab);
    }
    this.localPanel.classList.toggle("hidden", tab !== "local");
    this.urlPanel.classList.toggle("hidden", tab !== "url");
    this.updateThumbnail();
    this.updatePreview();
  }

  private async chooseLocalImage(): Promise<void> {
    const selected = await open({
      multiple: false,
      filters: [
        {
          name: "Images",
          extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"],
        },
      ],
    });
    if (!selected || Array.isArray(selected)) {
      return;
    }
    const idx = Math.max(selected.lastIndexOf("\\"), selected.lastIndexOf("/"));
    if (idx > 0) {
      this.callbacks.allowAssetDir?.(selected.slice(0, idx));
    }
    this.localPathInput.value = selected;
    this.updateThumbnail();
    this.updatePreview();
  }

  private currentSource(): string {
    return this.activeTab === "local"
      ? this.localPathInput.value.trim()
      : this.urlInput.value.trim();
  }

  private updateThumbnailFallback(failed = false): void {
    if (!this.thumbnail.hidden) {
      return;
    }
    const alt = this.altInput.value.trim();
    if (failed) {
      this.thumbnailHint.textContent = alt
        ? `Preview unavailable (${alt})`
        : "Preview unavailable for this path.";
    }
  }

  private updateThumbnail(): void {
    const source = this.currentSource();
    if (!source) {
      this.thumbnail.hidden = true;
      this.thumbnailHint.textContent =
        this.activeTab === "local"
          ? "Choose an image to preview it."
          : "Paste an image URL to preview it.";
      return;
    }

    const kind = classifyImageSource(source);
    if (kind === "data" || kind === "remote") {
      this.thumbnailHint.textContent = source;
      this.thumbnail.src = source;
      this.thumbnail.hidden = false;
      return;
    }

    const localPath = toLocalImagePath(source, kind, this.currentDir);
    if (!localPath) {
      this.thumbnail.hidden = true;
      this.updateThumbnailFallback(true);
      return;
    }

    this.thumbnailHint.textContent = localPath;
    this.thumbnail.src = convertFileSrc(localPath);
    this.thumbnail.hidden = false;
  }

  private updatePreview(): void {
    const source = this.currentSource();
    const alt = this.altInput.value.trim();
    const title = this.titleInput.value.trim();
    const width = Number(this.widthInput.value);
    const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
    const safeAlt = alt.replace(/]/g, "\\]");

    if (alt) {
      this.validationEl.classList.add("hidden");
      this.validationEl.textContent = "";
    }

    if (width > 0) {
      const titleAttr = title ? ` title="${title.replace(/"/g, "&quot;")}"` : "";
      this.preview.textContent = `<img src="${source || "path/to/image.png"}" alt="${alt.replace(/"/g, "&quot;")}" width="${Math.round(width)}"${titleAttr}>`;
    } else {
      this.preview.textContent = `![${safeAlt}](${source || "path/to/image.png"}${titlePart})`;
    }
  }

  private async submit(): Promise<void> {
    if (this.busy) {
      return;
    }
    const rawSource = this.currentSource();
    if (!rawSource) {
      if (this.activeTab === "local") {
        this.localPathInput.focus();
      } else {
        this.urlInput.focus();
      }
      return;
    }

    const alt = this.altInput.value.trim();
    if (!alt) {
      this.validationEl.textContent =
        "Please enter alt text for accessibility and fallback display.";
      this.validationEl.classList.remove("hidden");
      this.altInput.focus();
      return;
    }

    let source = rawSource;
    if (this.activeTab === "local" && this.copyCheckbox.checked) {
      this.busy = true;
      try {
        const copied = await this.callbacks.copyIntoProject(rawSource);
        if (copied) {
          source = copied;
        }
      } finally {
        this.busy = false;
      }
    }
    if (this.activeTab === "local") {
      source = source.replace(/\\/g, "/");
    }
    this.localPathInput.value = this.localPathInput.value || rawSource;

    const title = this.titleInput.value.trim();
    const width = Number(this.widthInput.value);
    const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
    const markdown =
      width > 0
        ? `<img src="${source}" alt="${alt.replace(/"/g, "&quot;")}" width="${Math.round(width)}"${title ? ` title="${title.replace(/"/g, "&quot;")}"` : ""}>`
        : `![${alt.replace(/]/g, "\\]")}](${source}${titlePart})`;

    const callback = this.onInsert;
    this.shell.close();
    callback?.(markdown);
  }
}
