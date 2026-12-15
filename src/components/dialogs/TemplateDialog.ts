import type { DocumentTemplateInfo } from "../../types";
import { ModalShell, dialogButton } from "../ModalShell";

export interface TemplateDialogRequest {
  resourceType: string;
  title: string;
  subject: string;
  topic: string;
  slug: string;
  description: string;
  relativePath: string;
}

export function slugifyTitle(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "untitled";
}

/**
 * Dialog for "New document from template": lists one template per project document type,
 * generates a URL-safe slug and front matter ID, and checks ID uniqueness live.
 */
export class TemplateDialog {
  private readonly shell: ModalShell;
  private readonly typeSelect: HTMLSelectElement;
  private readonly titleInput: HTMLInputElement;
  private readonly subjectInput: HTMLInputElement;
  private readonly topicInput: HTMLInputElement;
  private readonly slugInput: HTMLInputElement;
  private readonly pathInput: HTMLInputElement;
  private readonly descriptionInput: HTMLInputElement;
  private readonly previewIdEl: HTMLElement;
  private readonly validationEl: HTMLElement;
  private readonly createBtn: HTMLButtonElement;

  private existingIds = new Set<string>();
  private slugEdited = false;
  private pathEdited = false;
  private onSubmit: ((req: TemplateDialogRequest) => Promise<string | null>) | null = null;

  constructor() {
    this.shell = new ModalShell({
      ariaLabel: "New document from template",
      className: "insert-dialog",
    });

    const grid = document.createElement("div");
    grid.className = "dialog-field-grid";

    this.typeSelect = document.createElement("select");
    this.typeSelect.className = "settings-input";
    this.typeSelect.addEventListener("change", () => this.syncDerivedFields());

    this.titleInput = document.createElement("input");
    this.titleInput.type = "text";
    this.titleInput.className = "settings-input";
    this.titleInput.placeholder = "Introduction to Integration";
    this.titleInput.addEventListener("input", () => this.syncDerivedFields());

    this.subjectInput = document.createElement("input");
    this.subjectInput.type = "text";
    this.subjectInput.className = "settings-input";
    this.subjectInput.value = "mathematics";
    this.subjectInput.addEventListener("input", () => this.syncDerivedFields());

    this.topicInput = document.createElement("input");
    this.topicInput.type = "text";
    this.topicInput.className = "settings-input";
    this.topicInput.value = "calculus";
    this.topicInput.addEventListener("input", () => this.syncDerivedFields());

    this.slugInput = document.createElement("input");
    this.slugInput.type = "text";
    this.slugInput.className = "settings-input";
    this.slugInput.placeholder = "introduction-to-integration";
    this.slugInput.addEventListener("input", () => {
      this.slugEdited = this.slugInput.value.trim().length > 0;
      this.syncDerivedFields();
    });

    this.pathInput = document.createElement("input");
    this.pathInput.type = "text";
    this.pathInput.className = "settings-input";
    this.pathInput.addEventListener("input", () => {
      this.pathEdited = this.pathInput.value.trim().length > 0;
    });

    this.descriptionInput = document.createElement("input");
    this.descriptionInput.type = "text";
    this.descriptionInput.className = "settings-input";
    this.descriptionInput.placeholder = "Optional summary (10–300 chars; auto-filled if blank)";

    const makeField = (label: string, control: HTMLElement): HTMLLabelElement => {
      const wrap = document.createElement("label");
      wrap.className = "settings-field";
      const span = document.createElement("span");
      span.textContent = label;
      wrap.append(span, control);
      return wrap;
    };

    grid.append(
      makeField("Document type", this.typeSelect),
      makeField("Title", this.titleInput),
      makeField("Subject", this.subjectInput),
      makeField("Topic", this.topicInput),
      makeField("URL-safe slug", this.slugInput),
      makeField("Relative file path", this.pathInput),
      makeField("Description", this.descriptionInput),
    );

    this.previewIdEl = document.createElement("div");
    this.previewIdEl.className = "settings-hint";

    this.validationEl = document.createElement("div");
    this.validationEl.className = "dialog-validation";

    const cancelBtn = dialogButton("Cancel");
    cancelBtn.addEventListener("click", () => this.shell.close());

    this.createBtn = dialogButton("Create Document", "primary");
    this.createBtn.addEventListener("click", () => void this.handleCreate());

    this.shell.body.append(grid, this.previewIdEl, this.validationEl);
    this.shell.footer.append(cancelBtn, this.createBtn);
  }

  open(
    params: {
      templates: DocumentTemplateInfo[];
      existingIds: string[];
      hasProject: boolean;
    },
    onSubmit: (req: TemplateDialogRequest) => Promise<string | null>,
  ): void {
    this.onSubmit = onSubmit;
    this.existingIds = new Set(params.existingIds);
    this.slugEdited = false;
    this.pathEdited = false;

    this.typeSelect.innerHTML = "";
    for (const tpl of params.templates) {
      const opt = document.createElement("option");
      opt.value = tpl.resourceType;
      opt.textContent = `${tpl.label} (${tpl.resourceType})`;
      this.typeSelect.appendChild(opt);
    }

    this.titleInput.value = "";
    this.slugInput.value = "";
    this.descriptionInput.value = "";
    this.pathInput.value = "";
    this.pathInput.disabled = !params.hasProject;
    this.validationEl.textContent = "";

    this.shell.setTitle("New Document from Template");
    this.syncDerivedFields();
    this.shell.open();
    this.titleInput.focus();
  }

  private currentComputed(): { id: string; slug: string; subject: string; topic: string; relPath: string } {
    const subject = slugifyTitle(this.subjectInput.value);
    const topic = slugifyTitle(this.topicInput.value);
    const title = this.titleInput.value.trim();
    const slug = this.slugEdited
      ? slugifyTitle(this.slugInput.value)
      : slugifyTitle(title || `${this.typeSelect.value}-document`);
    const ext = this.typeSelect.value === "quiz" ? "quiz.md" : "md";
    const relPath = this.pathEdited
      ? this.pathInput.value.trim()
      : `${subject}/${topic}/${slug}.${ext}`;
    return {
      id: `${subject}.${topic}.${slug}`,
      slug,
      subject,
      topic,
      relPath,
    };
  }

  private syncDerivedFields(): void {
    const { id, slug, relPath } = this.currentComputed();
    if (!this.slugEdited) {
      this.slugInput.value = slug;
    }
    if (!this.pathEdited) {
      this.pathInput.value = relPath;
    }
    this.previewIdEl.textContent = `Document ID: ${id}`;

    const duplicate = this.existingIds.has(id);
    const titleTooShort = this.titleInput.value.trim().length > 0 && this.titleInput.value.trim().length < 3;
    const desc = this.descriptionInput.value.trim();
    const descTooShort = desc.length > 0 && desc.length < 10;

    if (duplicate) {
      this.validationEl.textContent = `Document ID "${id}" is already used in this project.`;
      this.createBtn.disabled = true;
    } else if (titleTooShort) {
      this.validationEl.textContent = "Title must be at least 3 characters.";
      this.createBtn.disabled = true;
    } else if (descTooShort) {
      this.validationEl.textContent = "Description must be at least 10 characters (or leave blank for auto-fill).";
      this.createBtn.disabled = true;
    } else {
      this.validationEl.textContent = "";
      this.createBtn.disabled = false;
    }
  }

  private async handleCreate(): Promise<void> {
    if (!this.onSubmit) {
      return;
    }
    const { subject, topic, slug, relPath } = this.currentComputed();
    const title = this.titleInput.value.trim() || `${this.typeSelect.value} document`;
    this.createBtn.disabled = true;
    const error = await this.onSubmit({
      resourceType: this.typeSelect.value,
      title,
      subject,
      topic,
      slug,
      description: this.descriptionInput.value.trim(),
      relativePath: relPath,
    });
    this.createBtn.disabled = false;
    if (error) {
      this.validationEl.textContent = error;
    } else {
      this.shell.close();
    }
  }
}
