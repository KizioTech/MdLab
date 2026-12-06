/**
 * Shared modal frame: overlay, focus trap, Esc handling, dialog roles, and a
 * header/body/footer layout used by Settings, App Info, and every insert dialog.
 */

export interface ModalShellOptions {
  ariaLabel: string;
  className?: string;
  /** Close when the dimmed backdrop is clicked. Defaults to true. */
  closeOnBackdrop?: boolean;
  onClose?: () => void;
}

let modalCounter = 0;

export class ModalShell {
  readonly backdrop: HTMLElement;
  readonly dialog: HTMLElement;
  readonly body: HTMLElement;
  readonly footer: HTMLElement;
  readonly titleEl: HTMLHeadingElement;
  private readonly options: ModalShellOptions;
  private readonly titleId: string;
  private lastFocus: HTMLElement | null = null;

  constructor(options: ModalShellOptions) {
    this.options = options;
    modalCounter += 1;
    this.titleId = `mdlab-modal-title-${modalCounter}`;

    this.backdrop = document.createElement("div");
    this.backdrop.className = "modal-backdrop hidden";
    this.backdrop.setAttribute("role", "dialog");
    this.backdrop.setAttribute("aria-modal", "true");
    this.backdrop.setAttribute("aria-labelledby", this.titleId);

    this.dialog = document.createElement("div");
    this.dialog.className = options.className
      ? `modal-shell ${options.className}`
      : "modal-shell";

    const header = document.createElement("div");
    header.className = "modal-shell-header";

    this.titleEl = document.createElement("h2");
    this.titleEl.id = this.titleId;
    this.titleEl.textContent = options.ariaLabel;

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "icon-btn";
    closeButton.textContent = "×";
    closeButton.title = "Close (Esc)";
    closeButton.setAttribute("aria-label", "Close dialog");
    closeButton.addEventListener("click", () => this.close());

    header.appendChild(this.titleEl);
    header.appendChild(closeButton);

    this.body = document.createElement("div");
    this.body.className = "modal-shell-body";

    this.footer = document.createElement("div");
    this.footer.className = "modal-shell-footer";

    this.dialog.appendChild(header);
    this.dialog.appendChild(this.body);
    this.dialog.appendChild(this.footer);
    this.backdrop.appendChild(this.dialog);
    document.body.appendChild(this.backdrop);

    this.backdrop.addEventListener("mousedown", (event) => {
      if (event.target === this.backdrop && this.options.closeOnBackdrop !== false) {
        this.close();
      }
    });

    document.addEventListener(
      "keydown",
      (event) => {
        if (!this.isOpen()) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          this.close();
          return;
        }
        if (event.key === "Tab") {
          this.trapFocus(event);
        }
      },
      true,
    );
  }

  setTitle(title: string): void {
    this.titleEl.textContent = title;
  }

  open(): void {
    this.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.backdrop.classList.remove("hidden");
    window.requestAnimationFrame(() => {
      const focusable = this.focusableElements();
      focusable[0]?.focus();
    });
  }

  close(): void {
    if (!this.isOpen()) {
      return;
    }
    this.backdrop.classList.add("hidden");
    this.lastFocus?.focus?.();
    this.options.onClose?.();
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains("hidden");
  }

  private focusableElements(): HTMLElement[] {
    const selector = [
      "a[href]",
      "button:not([disabled])",
      "input:not([disabled]):not([type='hidden'])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      "[contenteditable='true']",
      "[tabindex]:not([tabindex='-1'])",
    ].join(",");
    return Array.from(this.dialog.querySelectorAll<HTMLElement>(selector)).filter(
      (element) => element.offsetParent !== null,
    );
  }

  private trapFocus(event: KeyboardEvent): void {
    const focusable = this.focusableElements();
    if (focusable.length === 0) {
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (event.shiftKey && (active === first || !this.dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

/** Small helper for consistent dialog buttons. */
export function dialogButton(
  label: string,
  variant: "primary" | "ghost" | "danger" = "ghost",
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className =
    variant === "primary"
      ? "tb-btn primary-btn"
      : variant === "danger"
        ? "tb-btn danger-btn"
        : "tb-btn";
  button.textContent = label;
  return button;
}
