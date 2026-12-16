import { invoke } from "@tauri-apps/api/core";
import DOMPurify from "dompurify";
import { ModalShell, dialogButton } from "./ModalShell";
import type { AppInfo, PandocInfo, RenderResult, TexDetectionResult } from "../types";

const REPOSITORY_URL = "https://github.com/KizioTech/MdLab";
export const ISSUES_URL = `${REPOSITORY_URL}/issues`;
const RELEASES_URL = `${REPOSITORY_URL}/releases`;

export type InfoTab = "overview" | "whatsnew" | "credits" | "system";

/**
 * Dedicated App Info window with Overview, What's New, Credits, and System tabs.
 * Markdown from CHANGELOG.md and CREDITS.md is rendered through the Rust renderer
 * and sanitised exactly like the preview.
 */
export class AppInfoModal {
  private readonly shell: ModalShell;
  private readonly tabButtons = new Map<InfoTab, HTMLButtonElement>();
  private readonly panels = new Map<InfoTab, HTMLElement>();
  private readonly overview: HTMLElement;
  private readonly whatsNew: HTMLElement;
  private readonly credits: HTMLElement;
  private readonly system: HTMLElement;
  private info: AppInfo | null = null;
  private loadedTabs = new Set<InfoTab>();

  constructor() {
    this.shell = new ModalShell({
      ariaLabel: "About MarkdownLab",
      className: "app-info-modal",
    });

    const header = document.createElement("div");
    header.className = "app-info-hero";
    const mark = document.createElement("div");
    mark.className = "app-info-mark";
    mark.innerHTML =
      '<svg viewBox="0 0 32 32" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5.5A2.5 2.5 0 0 1 8.5 3H16v24H8.5A2.5 2.5 0 0 0 6 29.5V5.5z"/><path d="M26 5.5A2.5 2.5 0 0 0 23.5 3H16v24h7.5A2.5 2.5 0 0 1 26 29.5V5.5z"/></svg>';
    const title = document.createElement("div");
    title.className = "app-info-hero-text";
    const name = document.createElement("h1");
    name.textContent = "MarkdownLab";
    const tagline = document.createElement("p");
    tagline.textContent = "Offline-first Markdown workspace, reader, and LaTeX editor.";
    title.append(name, tagline);
    header.append(mark, title);

    const tabs = document.createElement("div");
    tabs.className = "dialog-tabs app-info-tabs";
    const tabDefs: Array<{ id: InfoTab; label: string }> = [
      { id: "overview", label: "Overview" },
      { id: "whatsnew", label: "What's New" },
      { id: "credits", label: "Credits" },
      { id: "system", label: "System" },
    ];
    for (const def of tabDefs) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dialog-tab";
      button.textContent = def.label;
      button.addEventListener("click", () => void this.switchTab(def.id));
      this.tabButtons.set(def.id, button);
      tabs.appendChild(button);
    }

    this.overview = this.makePanel("overview");
    this.whatsNew = this.makePanel("whatsnew");
    this.credits = this.makePanel("credits");
    this.system = this.makePanel("system");

    const close = dialogButton("Close", "primary");
    close.addEventListener("click", () => this.shell.close());
    this.shell.footer.appendChild(close);

    this.shell.body.append(header, tabs, ...this.panels.values());
    this.shell.body.addEventListener("click", (event) => {
      const anchor = (event.target as HTMLElement | null)?.closest("a");
      const href = anchor?.getAttribute("href");
      if (href && /^https?:\/\//i.test(href)) {
        event.preventDefault();
        window.open(href, "_blank", "noopener,noreferrer");
      }
    });
  }

  private makePanel(tab: InfoTab): HTMLElement {
    const panel = document.createElement("div");
    panel.className = "dialog-tab-panel app-info-panel";
    this.panels.set(tab, panel);
    return panel;
  }

  async open(tab: InfoTab = "overview"): Promise<void> {
    this.loadedTabs.clear();
    this.shell.open();
    await this.switchTab(tab);
  }

  private async switchTab(tab: InfoTab): Promise<void> {
    for (const [id, button] of this.tabButtons) {
      button.classList.toggle("active", id === tab);
    }
    for (const [id, panel] of this.panels) {
      panel.classList.toggle("hidden", id !== tab);
    }

    if (this.loadedTabs.has(tab)) {
      return;
    }
    this.loadedTabs.add(tab);

    try {
      if (!this.info) {
        this.info = await invoke<AppInfo>("get_app_info");
      }
      if (tab === "overview") {
        this.renderOverview(this.info);
      } else if (tab === "whatsnew") {
        await this.renderWhatsNew(this.info.releaseNotes);
      } else if (tab === "credits") {
        await this.renderCredits(this.info.credits);
      } else {
        await this.renderSystem(this.info);
      }
    } catch (error) {
      this.panels.get(tab)!.textContent = `Could not load app information: ${String(error)}`;
    }
  }

  private renderOverview(info: AppInfo): void {
    this.overview.replaceChildren();

    const summary = document.createElement("div");
    summary.className = "about-summary";
    const version = document.createElement("div");
    version.className = "about-version";
    version.textContent = `Version ${info.version}`;
    const description = document.createElement("p");
    description.textContent = info.description;
    const meta = document.createElement("p");
    meta.className = "settings-hint";
    meta.textContent = `${info.authors} · ${info.license} licence`;
    summary.append(version, description, meta);

    const links = document.createElement("div");
    links.className = "about-link-row";
    for (const link of [
      { label: "Repository", href: REPOSITORY_URL },
      { label: "Report an issue", href: ISSUES_URL },
      { label: "Releases", href: RELEASES_URL },
    ]) {
      const anchor = document.createElement("a");
      anchor.href = link.href;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.className = "about-link";
      anchor.textContent = link.label;
      links.appendChild(anchor);
    }

    const diagnostics = dialogButton("Copy diagnostics");
    diagnostics.addEventListener("click", async () => {
      const text = await this.buildDiagnostics(info);
      try {
        await navigator.clipboard.writeText(text);
        diagnostics.textContent = "Copied";
        window.setTimeout(() => {
          diagnostics.textContent = "Copy diagnostics";
        }, 1600);
      } catch {
        diagnostics.textContent = "Copy failed";
      }
    });

    const actions = document.createElement("div");
    actions.className = "about-actions";
    actions.appendChild(diagnostics);

    this.overview.append(summary, links, actions);
  }

  private async renderWhatsNew(markdown: string): Promise<void> {
    this.whatsNew.replaceChildren();
    const sections = markdown
      .split(/^## /m)
      .slice(1)
      .map((section) => `## ${section}`);

    if (sections.length === 0) {
      this.whatsNew.textContent = "No release notes are bundled with this build.";
      return;
    }

    const header = document.createElement("p");
    header.className = "settings-hint";
    header.textContent = "Release notes are bundled with the app. Newest releases are expanded.";
    this.whatsNew.appendChild(header);

    for (let index = 0; index < sections.length; index += 1) {
      const section = sections[index];
      const headingLine = section.split("\n", 1)[0].replace(/^##\s*/, "").trim();
      const body = section.slice(section.indexOf("\n") + 1);

      const details = document.createElement("details");
      details.className = "changelog-card";
      details.open = index === 0;

      const summary = document.createElement("summary");
      summary.textContent = headingLine;
      details.appendChild(summary);

      const bodyEl = document.createElement("div");
      bodyEl.className = "markdown-body about-md";
      bodyEl.innerHTML = await this.renderMarkdown(body);
      details.appendChild(bodyEl);
      this.whatsNew.appendChild(details);
    }
  }

  private async renderCredits(markdown: string): Promise<void> {
    this.credits.replaceChildren();
    const body = document.createElement("div");
    body.className = "markdown-body about-md";
    body.innerHTML = await this.renderMarkdown(markdown);
    this.credits.appendChild(body);
  }

  private async renderSystem(info: AppInfo): Promise<void> {
    this.system.replaceChildren();

    let detection: TexDetectionResult | null = null;
    let pandoc: PandocInfo | null = null;
    let settingsPath = "";
    try {
      [detection, pandoc, settingsPath] = await Promise.all([
        invoke<TexDetectionResult>("detect_tex", { forceRescan: false }),
        invoke<PandocInfo>("get_pandoc_info"),
        invoke<string>("get_settings_path"),
      ]);
    } catch {
      // Individual rows fall back to "Unavailable".
    }

    const grid = document.createElement("div");
    grid.className = "about-system-grid";

    const row = (label: string, value: string, mono = false): void => {
      const key = document.createElement("span");
      key.className = "about-system-key";
      key.textContent = label;
      const val = document.createElement("span");
      val.className = mono ? "about-system-value mono" : "about-system-value";
      val.textContent = value;
      grid.append(key, val);
    };

    row("Version", info.version);
    row("Operating system", info.os || navigator.platform || "Unknown");
    row("Architecture", info.arch || "Unknown");
    row("WebView", info.webviewVersion || "Unavailable");
    row(
      "TeX distribution",
      detection?.available
        ? `${detection.distribution} (${detection.preferredEngine ?? "no engine"} + dvisvgm)`
        : "Not detected (built-in math still works offline)",
    );
    row("dvisvgm", detection?.dvisvgm?.path ?? "Not found", true);
    row(
      "Pandoc",
      pandoc?.available
        ? `${pandoc.version ?? "installed"}${pandoc.pdfEngine ? ` · PDF: ${pandoc.pdfEngine}` : ""}`
        : "Not installed (HTML and Markdown export still work)",
    );
    row("Settings file", settingsPath || "Unavailable", true);

    const actions = document.createElement("div");
    actions.className = "about-actions";
    const openSettings = dialogButton("Open settings folder");
    openSettings.disabled = settingsPath === "";
    openSettings.addEventListener("click", async () => {
      try {
        await invoke("open_settings_folder");
      } catch (error) {
        openSettings.textContent = `Failed: ${String(error)}`;
      }
    });
    const copy = dialogButton("Copy diagnostics");
    copy.addEventListener("click", async () => {
      const text = await this.buildDiagnostics(info);
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = "Copied";
        window.setTimeout(() => {
          copy.textContent = "Copy diagnostics";
        }, 1600);
      } catch {
        copy.textContent = "Copy failed";
      }
    });
    actions.append(openSettings, copy);

    this.system.append(grid, actions);
  }

  private async renderMarkdown(markdown: string): Promise<string> {
    const result = await invoke<RenderResult>("render_markdown", { markdown });
    return DOMPurify.sanitize(result.html, {
      USE_PROFILES: { html: true },
      ADD_ATTR: ["target", "align"],
    });
  }

  private async buildDiagnostics(info: AppInfo): Promise<string> {
    let detection: TexDetectionResult | null = null;
    let pandoc: PandocInfo | null = null;
    let settingsPath = "";
    try {
      [detection, pandoc, settingsPath] = await Promise.all([
        invoke<TexDetectionResult>("detect_tex", { forceRescan: false }),
        invoke<PandocInfo>("get_pandoc_info"),
        invoke<string>("get_settings_path"),
      ]);
    } catch {
      // Keep diagnostics partial.
    }

    return [
      `MarkdownLab ${info.version}`,
      `OS: ${info.os || navigator.platform || "unknown"} (${info.arch || "unknown"})`,
      `WebView: ${info.webviewVersion || "unknown"}`,
      `User agent: ${navigator.userAgent}`,
      `TeX: ${detection?.available ? `${detection.distribution} / ${detection.preferredEngine ?? "none"}` : "not detected"}`,
      `dvisvgm: ${detection?.dvisvgm?.path ?? "not found"}`,
      `Pandoc: ${pandoc?.available ? pandoc.version ?? "installed" : "not installed"}`,
      `Settings: ${settingsPath || "unknown"}`,
      `Timestamp: ${new Date().toISOString()}`,
    ].join("\n");
  }
}
