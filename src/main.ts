import "./themes/themes.css";
import "./themes/base.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirm, open, save } from "@tauri-apps/plugin-dialog";
import { CodeEditor } from "./editor/CodeEditor";
import { MarkdownPreview } from "./preview/MarkdownPreview";
import type { MathRenderConfig } from "./preview/mathRenderer";
import { Ribbon } from "./components/Ribbon";
import { TabBar } from "./components/TabBar";
import { FileTree } from "./components/FileTree";
import { TocSidebar } from "./components/TocSidebar";
import { QuickSwitcher, type QuickSwitcherItem } from "./components/QuickSwitcher";
import { SettingsModal, type SettingsPatch, type SettingsPreviewPatch, type SettingsSection } from "./components/SettingsModal";
import { AppInfoModal, ISSUES_URL } from "./components/AppInfoModal";
import { CommandRegistry, createDefaultCommandState, type CommandState } from "./commands/registry";
import { createAppCommands, type CommandHandlers } from "./commands/catalog";
import { DashboardView } from "./components/DashboardView";
import { StartScreen } from "./components/StartScreen";
import { upsertRecentFile, removeRecentFile } from "./utils/startScreen";
import { ExportModal } from "./components/ExportModal";
import { PrintPreviewModal } from "./components/PrintPreviewModal";
import { TableDialog } from "./components/dialogs/TableDialog";
import { LinkDialog } from "./components/dialogs/LinkDialog";
import { ImageDialog } from "./components/dialogs/ImageDialog";
import { CodeDialog } from "./components/dialogs/CodeDialog";
import { MathDialog } from "./components/dialogs/MathDialog";
import { TemplateDialog } from "./components/dialogs/TemplateDialog";
import { findTableAtLine } from "./utils/tableModel";
import { relativePathFrom } from "./utils/markdownPaths";
import { applyAppearanceSettings } from "./themes/themeManager";
import type {
  AppSettings,
  DashboardCard,
  ExternalFileEvent,
  FileData,
  LayoutPreset,
  LintRuleConfig,
  LoadedStylesheets,
  ProjectTree,
  ProjectTreeChangedEvent,
  RenderResult,
  ScaffoldedDocument,
  SplitOrientation,
  TabDocument,
  TemplateCatalog,
  TexDetectionResult,
  ThemeId,
  TocItem,
  ViewMode,
  WorkspaceIssue,
  WorkspaceValidationReport,
} from "./types";

const DEBOUNCE_RENDER_MS = 150;
const AUTOSAVE_DELAY_MS = 1000;
const SETTINGS_SAVE_DELAY_MS = 300;

function normalizePath(p: string): string {
  return p.replace(/[\\/]+/g, "\\").toLowerCase();
}

function parentDirOf(filePath: string): string | null {
  const idx = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
  if (idx <= 0) {
    return null;
  }
  return filePath.slice(0, idx);
}

function joinPath(dir: string, relative: string): string {
  const cleanDir = dir.replace(/[\\/]+$/, "");
  const cleanRel = relative.replace(/^[\\/]+/, "");
  const sep = cleanDir.includes("\\") ? "\\" : "/";
  return `${cleanDir}${sep}${cleanRel.split("/").join(sep)}`;
}

class MarkdownLabApp {
  private readonly root: HTMLElement;
  private readonly ribbon: Ribbon;
  private readonly fileTree: FileTree;
  private readonly sidebarDivider: HTMLElement;
  private readonly tocSidebar: TocSidebar;
  private readonly tocDivider: HTMLElement;
  private readonly tabBar: TabBar;
  private readonly externalBanner: HTMLElement;
  private readonly externalBannerText: HTMLElement;
  private readonly externalReloadBtn: HTMLButtonElement;
  private readonly externalDismissBtn: HTMLButtonElement;
  private readonly workspaceMain: HTMLElement;
  private readonly editorPane: HTMLElement;
  private readonly splitDivider: HTMLElement;
  private readonly previewPane: HTMLElement;
  private readonly dashboardView: DashboardView;
  private readonly startScreen: StartScreen;
  private readonly statusLeft: HTMLElement;
  private readonly statusRight: HTMLElement;
  private readonly statusStatsEl: HTMLElement;
  private readonly mathBadgeButton: HTMLButtonElement;
  private readonly quickSwitcher: QuickSwitcher;
  private readonly settingsModal: SettingsModal;
  private readonly appInfoModal: AppInfoModal;
  private readonly exportModal: ExportModal;
  private readonly printPreviewModal: PrintPreviewModal;
  private readonly tableDialog: TableDialog;
  private readonly linkDialog: LinkDialog;
  private readonly imageDialog: ImageDialog;
  private readonly codeDialog: CodeDialog;
  private readonly mathDialog: MathDialog;
  private readonly templateDialog: TemplateDialog;
  private readonly commands: CommandRegistry;

  private editor!: CodeEditor;
  private preview!: MarkdownPreview;

  private tabs: TabDocument[] = [];
  private activeTabId: string | null = null;
  private tabCounter = 0;

  private project: ProjectTree | null = null;
  private texDetection: TexDetectionResult | null = null;
  private settingsPath = "";
  private loadedStylesheets: LoadedStylesheets = {
    previewCss: null,
    printCss: null,
    resolvedPreviewPath: null,
    resolvedPrintPath: null,
    errors: [],
  };

  private settings: AppSettings = {
    recentProjects: [],
    recentProjectTimestamps: {},
    recentFiles: [],
    projectSessions: {},
    projectMathConfigs: {},
    projectStyleConfigs: {},
    lastProject: null,
    looseTabs: [],
    looseActiveTab: null,
    viewMode: "split",
    splitOrientation: "vertical",
    layoutPreset: "developer",
    theme: "system",
    fontFamily: "sans",
    editorFontSize: 14,
    previewFontSize: 16,
    lineHeight: 1.7,
    contentWidth: 780,
    themeOverrides: {},
    autosave: false,
    loadRemoteImages: true,
    sidebarVisible: true,
    sidebarWidth: 260,
    tocVisible: true,
    tocWidth: 240,
    mathEngine: "builtin",
    builtinMathEngine: "katex",
    rawHtmlPolicy: "allow",
    lintRules: {
      h1InBody: true,
      skippedHeadingLevels: true,
      missingDescription: true,
      orphanSolution: true,
    },
    ribbonCollapsed: false,
    showStartScreen: true,
    globalPreviewStylesheet: "",
    globalPrintStylesheet: "",
    globalMacros: "",
    globalPreamble: "",
  };

  private splitRatio = 0.5;
  private renderTimer: number | null = null;
  private autosaveTimer: number | null = null;
  private settingsTimer: number | null = null;
  private renderSeq = 0;
  private previewDirtyInCodeMode = false;
  private allowWindowClose = false;
  private closePromptActive = false;
  private scrollSyncFrame: number | null = null;
  private pendingScrollSource: "editor" | "preview" | null = null;
  private expectedEditorScrollTop: number | null = null;
  private expectedPreviewScrollTop: number | null = null;
  private lastNonDashboardPreset: Exclude<LayoutPreset, "dashboard"> = "developer";
  private settingsPreviewSnapshot: SettingsPreviewPatch | null = null;
  private pendingPreviewMarkdown: string | null = null;
  private currentToc: TocItem[] = [];

  constructor(root: HTMLElement) {
    this.root = root;

    const shell = document.createElement("div");
    shell.className = "app-shell";

    // The registry is built first: every piece of chrome below dispatches through it.
    this.commands = new CommandRegistry(createAppCommands(this.createCommandHandlers()));

    this.ribbon = new Ribbon({
      commands: this.commands,
      onSelectRecentProject: (path) => void this.openProjectFolder(path, true),
      onCollapsedChange: (collapsed) => {
        this.settings.ribbonCollapsed = collapsed;
        this.scheduleSettingsSave();
      },
      onExitFocus: () => {
        if (this.viewMode !== "preview") {
          this.editor.focus();
        }
      },
    });

    const bodyFrame = document.createElement("div");
    bodyFrame.className = "body-frame";

    this.fileTree = new FileTree({
      onOpenFolder: () => void this.openFolderDialog(),
      onCloseWorkspace: () => void this.closeProjectFolder(),
      onRevealWorkspace: () => void this.revealActiveWorkspace(),
      onOpenProjectPath: (path) => void this.openProjectFolder(path, true),
      onRemoveRecentProject: (path) => this.removeRecentProject(path),
      onClearRecentProjects: () => this.clearRecentProjects(),
      onOpenFile: (path, line) => void this.openFileAndScroll(path, line),
      onCreateFileInProject: (rel) => void this.createFileInProject(rel),
      onNewFromTemplate: () => void this.openTemplateDialog(),
      onRefreshProject: () => void this.refreshActiveProject(),
      onValidateProject: () => void this.validateActiveProject(),
    });

    this.sidebarDivider = document.createElement("div");
    this.sidebarDivider.className = "sidebar-divider";

    const workspaceCol = document.createElement("div");
    workspaceCol.className = "workspace-column";

    this.tabBar = new TabBar({
      onSelectTab: (id) => this.activateTab(id),
      onCloseTab: (id) => void this.closeTab(id),
      onNewTab: () => this.newTab(),
    });

    this.externalBanner = document.createElement("div");
    this.externalBanner.className = "external-banner hidden";
    this.externalBanner.setAttribute("role", "status");
    this.externalBanner.setAttribute("aria-live", "polite");
    this.externalBannerText = document.createElement("span");
    const bannerActions = document.createElement("div");
    bannerActions.className = "external-banner-actions";
    this.externalReloadBtn = document.createElement("button");
    this.externalReloadBtn.type = "button";
    this.externalReloadBtn.className = "tb-btn primary-btn";
    this.externalReloadBtn.textContent = "Reload from disk";
    this.externalReloadBtn.addEventListener("click", () => void this.reloadActiveTabFromDisk());

    this.externalDismissBtn = document.createElement("button");
    this.externalDismissBtn.type = "button";
    this.externalDismissBtn.className = "tb-btn";
    this.externalDismissBtn.textContent = "Keep mine";
    this.externalDismissBtn.addEventListener("click", () => this.dismissExternalBanner());

    bannerActions.appendChild(this.externalReloadBtn);
    bannerActions.appendChild(this.externalDismissBtn);
    this.externalBanner.appendChild(this.externalBannerText);
    this.externalBanner.appendChild(bannerActions);

    this.workspaceMain = document.createElement("main");
    this.workspaceMain.className = "workspace-main";

    this.editorPane = document.createElement("section");
    this.editorPane.className = "pane editor-pane";
    this.editorPane.setAttribute("aria-label", "Markdown editor");

    this.splitDivider = document.createElement("div");
    this.splitDivider.className = "split-divider";
    this.splitDivider.setAttribute("role", "separator");

    this.previewPane = document.createElement("section");
    this.previewPane.className = "pane preview-pane";
    this.previewPane.setAttribute("aria-label", "Markdown preview");

    this.workspaceMain.appendChild(this.editorPane);
    this.workspaceMain.appendChild(this.splitDivider);
    this.workspaceMain.appendChild(this.previewPane);

    this.dashboardView = new DashboardView({
      onOpenCard: async (path) => {
        await this.openFileByPath(path, true);
        await this.applyLayoutPreset(this.lastNonDashboardPreset, true);
      },
      onOpenFolder: () => void this.openFolderDialog(),
      onOpenRecentProject: async (path) => {
        const opened = await this.openProjectFolder(path, true);
        if (opened) {
          await this.refreshDashboard();
        }
      },
      onExitDashboard: () => void this.applyLayoutPreset(this.lastNonDashboardPreset, true),
    });

    this.startScreen = new StartScreen({
      onNewFile: () => this.newTab(),
      onNewFromTemplate: () => void this.openTemplateDialog(),
      onOpenFile: () => void this.openFileDialog(),
      onOpenFolder: () => void this.openFolderDialog(),
      onOpenSample: () => void this.openSampleTab(),
      onOpenProject: (path) => void this.openProjectFolder(path, true),
      onRemoveProject: (path) => this.removeRecentProject(path),
      onOpenRecentFile: (path) => void this.openFileByPath(path, true),
      onRemoveRecentFile: (path) => this.removeRecentFileEntry(path),
      onOpenWhatsNew: () => void this.appInfoModal.open("whatsnew"),
      onOpenShortcuts: () => this.openSettingsModal("shortcuts"),
      onOpenGitHub: () => window.open("https://github.com/KizioTech/MdLab", "_blank", "noopener,noreferrer"),
    });

    workspaceCol.appendChild(this.tabBar.element);
    workspaceCol.appendChild(this.externalBanner);
    workspaceCol.appendChild(this.workspaceMain);
    workspaceCol.appendChild(this.startScreen.element);
    workspaceCol.appendChild(this.dashboardView.element);

    this.tocDivider = document.createElement("div");
    this.tocDivider.className = "sidebar-divider";

    this.tocSidebar = new TocSidebar({
      onSelectHeading: (item) => this.jumpToHeading(item),
    });

    bodyFrame.appendChild(this.fileTree.element);
    bodyFrame.appendChild(this.sidebarDivider);
    bodyFrame.appendChild(workspaceCol);
    bodyFrame.appendChild(this.tocDivider);
    bodyFrame.appendChild(this.tocSidebar.element);

    const statusBar = document.createElement("footer");
    statusBar.className = "statusbar";
    this.statusLeft = document.createElement("div");
    this.statusLeft.className = "statusbar-group";
    this.statusLeft.setAttribute("aria-live", "polite");
    this.statusRight = document.createElement("div");
    this.statusRight.className = "statusbar-group";

    this.statusStatsEl = document.createElement("span");
    this.mathBadgeButton = document.createElement("button");
    this.mathBadgeButton.type = "button";
    this.mathBadgeButton.className = "math-badge-btn";
    this.mathBadgeButton.textContent = "Math: KaTeX";
    this.mathBadgeButton.title = "Configure Math / LaTeX settings (Ctrl+,)";
    this.mathBadgeButton.addEventListener("click", () => this.openSettingsModal("math"));

    this.statusRight.appendChild(this.statusStatsEl);
    this.statusRight.appendChild(this.mathBadgeButton);

    statusBar.appendChild(this.statusLeft);
    statusBar.appendChild(this.statusRight);

    shell.appendChild(this.ribbon.element);
    shell.appendChild(bodyFrame);
    shell.appendChild(statusBar);
    this.root.appendChild(shell);

    this.editor = new CodeEditor({
      parent: this.editorPane,
      initialContent: "",
      onChange: (value) => this.handleEditorChange(value),
      onPasteImage: (file) => this.savePastedImage(file),
    });
    this.preview = new MarkdownPreview(this.previewPane, {
      onOpenRelativeFile: (absPath) => void this.openFileByPath(absPath, true),
      resolveProjectPath: (rootRelative) => {
        if (!this.project) {
          return null;
        }
        return joinPath(this.project.rootPath, rootRelative);
      },
      onReplaceLines: (startLine, endLine, markdown) => {
        this.editor.replaceLines(startLine, endLine, markdown);
      },
      onTableEditStateChange: (editing) => {
        if (!editing && this.pendingPreviewMarkdown !== null) {
          const pending = this.pendingPreviewMarkdown;
          this.pendingPreviewMarkdown = null;
          void this.renderNow(pending);
        }
      },
      onInsertTableRequested: () => this.openTableDialog(),
    });

    this.quickSwitcher = new QuickSwitcher({
      onSelect: (path) => void this.openFileByPath(path),
    });

    this.settingsModal = new SettingsModal({
      onApplySettings: (patch) => this.applySettingsPatch(patch),
      onPreviewSettings: (patch) => this.previewSettings(patch),
      onCancelPreview: () => this.cancelSettingsPreview(),
      onRescanTex: async () => {
        this.texDetection = await invoke<TexDetectionResult>("detect_tex", { forceRescan: true });
        this.refreshMathBadge();
        return this.texDetection;
      },
      onClearTexCache: async () => {
        return invoke<number>("clear_tex_cache");
      },
      onOpenSettingsFolder: () => {
        void invoke("open_settings_folder").catch((error) => {
          this.preview.showError(`Could not open settings folder: ${String(error)}`);
        });
      },
      onOpenDefaultApps: () => {
        void invoke("open_default_apps_settings").catch((error) => {
          this.preview.showError(String(error));
        });
      },
      onOpenExport: () => this.openExportModal(),
    });

    this.appInfoModal = new AppInfoModal();
    this.tableDialog = new TableDialog();
    this.linkDialog = new LinkDialog();
    this.imageDialog = new ImageDialog({
      copyIntoProject: (absolutePath) => this.copyImageIntoProject(absolutePath),
      allowAssetDir: (dirPath) => this.allowAssetDir(dirPath),
    });
    this.codeDialog = new CodeDialog();
    this.mathDialog = new MathDialog();
    this.templateDialog = new TemplateDialog();

    this.exportModal = new ExportModal({
      onPrintToPdf: () => this.printActiveDocument(),
      onOpenPrintPreview: () => this.printPreviewModal.open(),
      getRenderedHtml: () => this.preview.getRenderedHtml(),
      getExtraCss: () => this.combinedExportCss(),
      onRefreshProject: () => this.refreshActiveProject(),
    });

    this.printPreviewModal = new PrintPreviewModal({
      getRenderedHtml: () => this.preview.getRenderedHtml(),
      getTitle: () => this.getActiveTab()?.name ?? "Document",
      getStylesheets: () => this.loadedStylesheets,
      onPrintSystem: () => this.printActiveDocument(),
    });

    this.initSidebarResize();
    this.initTocResize();
    this.initSplitDrag();
    this.initSyncedScroll();
    this.initKeyboardShortcuts();
    this.initOsThemeListener();
  }

  /**
   * The single place where registry ids are bound to app behaviour. Handlers stay
   * thin: they call the same methods the old toolbar buttons used.
   */
  private createCommandHandlers(): CommandHandlers {
    return {
      newFile: () => this.newTab(),
      newFromTemplate: () => void this.openTemplateDialog(),
      openFile: () => void this.openFileDialog(),
      openFolder: () => void this.openFolderDialog(),
      save: () => void this.saveActiveTab(false),
      saveAs: () => void this.saveActiveTab(true),
      closeWorkspace: () => void this.closeProjectFolder(),
      openExport: () => this.openExportModal(),
      openPrintPreview: () => this.printPreviewModal.open(),
      toggleSidebar: () => this.toggleSidebar(),
      toggleOutline: () => this.toggleToc(),
      openQuickSwitcher: () => this.openQuickSwitcher(),
      openDashboard: () =>
        void this.applyLayoutPreset(
          this.settings.layoutPreset === "dashboard" ? this.lastNonDashboardPreset : "dashboard",
          true,
        ),
      revealWorkspace: () => void this.revealActiveWorkspace(),
      collapseAllFiles: () => this.fileTree.collapseAll(),
      focusFileFilter: () => this.fileTree.focusFilter(),
      validateWorkspace: () => void this.validateActiveProject(),
      toggleValidationPanel: () => void this.toggleValidationPanel(),
      setLintRule: (rule, value) => this.setLintRule(rule, value),
      undo: () => this.editor.undo(),
      redo: () => this.editor.redo(),
      bold: () => this.editor.wrapSelection("**", "**", "bold text"),
      italic: () => this.editor.wrapSelection("*", "*", "italic text"),
      strikethrough: () => this.editor.wrapSelection("~~", "~~", "strikethrough"),
      inlineCode: () => this.editor.wrapSelection("`", "`", "code"),
      heading: (level) => this.editor.toggleHeading(level),
      bulletList: () => this.editor.toggleLinePrefix("- "),
      orderedList: () => this.editor.toggleLinePrefix("1. "),
      taskList: () => this.editor.toggleLinePrefix("- [ ] "),
      quote: () => this.editor.toggleLinePrefix("> "),
      align: (align) => this.editor.applyAlignment(align),
      alignFigure: () => this.editor.insertAlignedFigure("center"),
      find: () => this.editor.openFind(),
      insertTable: () => this.openTableDialog(),
      editTable: () => this.editTableAtCursor(),
      insertLink: () => this.openLinkDialog(),
      insertImage: () => this.openImageDialog(),
      insertCodeBlock: () => this.openCodeDialog(),
      insertMath: () => this.openMathDialog(),
      insertMermaid: () =>
        this.editor.insertBlock("```mermaid\ngraph TD\n  A --> B\n```"),
      insertHorizontalRule: () => this.editor.insertBlock("---"),
      insertCallout: (kind) => this.editor.insertBlock(`> [!${kind}]\n> `),
      insertQuiz: () =>
        this.editor.insertBlock(
          "```quiz\nid: q1\ntype: single-choice\nquestion: |\n  Replace with your question.\noptions:\n  - Option A\n  - Option B\nanswer: 1\nexplanation: |\n  Explain why Option A is correct.\n```",
        ),
      setViewMode: (mode) => this.setViewMode(mode),
      cycleViewMode: () => this.cycleViewMode(),
      toggleSplitOrientation: () => this.toggleSplitOrientation(),
      setTheme: (theme) => this.setTheme(theme),
      setLayoutPreset: (preset) => void this.applyLayoutPreset(preset, true),
      openStylesheetSettings: () => this.openSettingsModal("preview"),
      openSample: () => void this.openSampleTab(),
      openShortcuts: () => this.openSettingsModal("shortcuts"),
      openWhatsNew: () => void this.appInfoModal.open("whatsnew"),
      openAbout: () => void this.appInfoModal.open("overview"),
      reportIssue: () => window.open(ISSUES_URL, "_blank", "noopener,noreferrer"),
      openSettings: () => this.openSettingsModal("appearance"),
      focusCommandSearch: () => this.ribbon.focusCommandSearch(),
      toggleAutosave: () => this.toggleAutosave(),
      closeTab: () => {
        if (this.activeTabId) {
          void this.closeTab(this.activeTabId);
        }
      },
      nextTab: () => this.cycleTab(1),
      previousTab: () => this.cycleTab(-1),
    };
  }

  /** Snapshot of everything commands may ask about, rebuilt on each change. */
  private buildCommandState(): CommandState {
    const tab = this.getActiveTab();
    return {
      hasDocument: tab !== null,
      hasWorkspace: this.project !== null,
      isDirty: tab?.isDirty ?? false,
      documentPath: tab?.path ?? null,
      documentCount: this.tabs.length,
      viewMode: this.settings.viewMode,
      splitOrientation: this.settings.splitOrientation,
      sidebarVisible: this.settings.sidebarVisible,
      tocVisible: this.settings.tocVisible,
      autosave: this.settings.autosave,
      layoutPreset: this.settings.layoutPreset,
      theme: this.settings.theme,
      lintRules: this.settings.lintRules ?? createDefaultCommandState().lintRules,
    };
  }

  /** Keeps command availability in sync with the app. Cheap: pure comparisons. */
  private refreshCommands(): void {
    if (!this.commands) {
      return;
    }
    this.commands.setState(this.buildCommandState());
  }

  private cycleViewMode(): void {
    const order: ViewMode[] = ["code", "split", "preview"];
    const next = order[(order.indexOf(this.settings.viewMode) + 1) % order.length];
    this.setViewMode(next);
  }

  private cycleTab(delta: number): void {
    if (this.tabs.length < 2) {
      return;
    }
    const current = this.tabs.findIndex((tab) => tab.id === this.activeTabId);
    const next = (current + delta + this.tabs.length) % this.tabs.length;
    this.activateTab(this.tabs[next].id);
  }

  async init(): Promise<void> {
    try {
      const [loaded, cfgPath] = await Promise.all([
        invoke<AppSettings>("get_settings"),
        invoke<string>("get_settings_path"),
      ]);
      this.settings = { ...this.settings, ...loaded };
      this.settingsPath = cfgPath;
    } catch {
      // Keep default settings if config cannot be read yet.
    }

    if (this.settings.layoutPreset !== "dashboard") {
      this.lastNonDashboardPreset = this.settings.layoutPreset;
    }

    applyAppearanceSettings(this.settings);
    this.preview.setLoadRemoteImages(this.settings.loadRemoteImages !== false);
    this.applySidebarState();
    this.applyTocState();
    this.setSplitOrientation(this.settings.splitOrientation, false);
    this.setViewMode(this.settings.viewMode, false);
    this.ribbon.setCollapsed(Boolean(this.settings.ribbonCollapsed), false);
    this.ribbon.setRecentProjects(this.settings.recentProjects, this.settings.lastProject);
    this.refreshMathBadge();

    void invoke<TexDetectionResult>("detect_tex", { forceRescan: false })
      .then((det) => {
        this.texDetection = det;
        this.refreshMathBadge();
        const active = this.getActiveTab();
        if (active && this.settings.mathEngine !== "builtin") {
          void this.renderNow(active.content);
        }
      })
      .catch(() => {});

    await this.setupEventListeners();

    const launchFiles = await invoke<string[]>("take_launch_files").catch(() => []);

    if (this.settings.lastProject) {
      const opened = await this.openProjectFolder(this.settings.lastProject, true);
      if (!opened && this.tabs.length === 0 && launchFiles.length === 0) {
        if (this.settings.showStartScreen === false) {
          this.newTab();
        } else {
          this.refreshChrome();
        }
      }
    } else if (this.settings.looseTabs.length > 0) {
      for (const tabPath of this.settings.looseTabs) {
        await this.openFileByPath(tabPath, false);
      }
      if (this.settings.looseActiveTab) {
        const match = this.tabs.find((t) => t.path === this.settings.looseActiveTab);
        if (match) {
          this.activateTab(match.id);
        }
      }
      if (this.tabs.length === 0 && launchFiles.length === 0) {
        if (this.settings.showStartScreen === false) {
          this.newTab();
        } else {
          this.refreshChrome();
        }
      }
    } else if (launchFiles.length === 0) {
      if (this.settings.showStartScreen === false) {
        this.newTab();
      } else {
        this.refreshChrome();
      }
    }

    if (launchFiles.length > 0) {
      await this.openExternalLaunchFiles(launchFiles);
    } else if (this.settings.layoutPreset === "dashboard") {
      await this.applyLayoutPreset("dashboard", false);
    } else {
      document.body.dataset.preset = this.settings.layoutPreset;
    }

    await this.syncWatches();
    await this.refreshProjectStylesheets();
  }

  private async openExternalLaunchFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) {
      return;
    }
    if (this.settings.layoutPreset === "dashboard") {
      await this.applyLayoutPreset(this.lastNonDashboardPreset, false);
    }
    for (const path of paths) {
      await this.openFileByPath(path, true);
    }
  }

  private initOsThemeListener(): void {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) {
      return;
    }
    mq.addEventListener("change", () => {
      if (this.settings.theme === "system") {
        applyAppearanceSettings(this.settings);
        const active = this.getActiveTab();
        if (active) {
          void this.renderNow(active.content);
        }
      }
    });
  }

  private setTheme(theme: ThemeId): void {
    const prevMode = document.documentElement.dataset.themeMode;
    this.settings.theme = theme;
    applyAppearanceSettings(this.settings);
    this.refreshCommands();
    this.scheduleSettingsSave();
    const nextMode = document.documentElement.dataset.themeMode;
    const active = this.getActiveTab();
    if (active && prevMode !== nextMode) {
      void this.renderNow(active.content);
    }
  }

  private async applyLayoutPreset(preset: LayoutPreset, persist: boolean): Promise<void> {
    this.settings.layoutPreset = preset;
    document.body.dataset.preset = preset;

    if (preset !== "dashboard") {
      this.lastNonDashboardPreset = preset;
    }

    const isDashboard = preset === "dashboard";
    this.tabBar.element.classList.toggle("hidden", isDashboard);
    this.workspaceMain.classList.toggle("hidden", isDashboard);
    this.dashboardView.setVisible(isDashboard);

    if (isDashboard) {
      this.settings.sidebarVisible = false;
      this.settings.tocVisible = false;
      this.applySidebarState();
      this.applyTocState();
      this.ribbon.setPresetMinimized(true);
      await this.refreshDashboard();
      this.syncStartScreen();
      this.refreshCommands();
    } else if (preset === "writer") {
      this.settings.sidebarVisible = false;
      this.settings.tocVisible = false;
      this.applySidebarState();
      this.applyTocState();
      this.ribbon.setCollapsed(Boolean(this.settings.ribbonCollapsed), false);
      // Writer uses the rendered preview so tables and blocks can be edited in place.
      this.setViewMode("preview", false);
      this.syncStartScreen();
    } else if (preset === "reader") {
      this.settings.sidebarVisible = false;
      this.settings.tocVisible = true;
      this.applySidebarState();
      this.applyTocState();
      this.ribbon.setPresetMinimized(true);
      this.setViewMode("preview", false);
      this.syncStartScreen();
    } else {
      // developer
      this.settings.sidebarVisible = true;
      this.settings.tocVisible = true;
      this.applySidebarState();
      this.applyTocState();
      this.ribbon.setCollapsed(Boolean(this.settings.ribbonCollapsed), false);
      this.setViewMode("split", false);
      this.syncStartScreen();
    }

    if (persist) {
      this.scheduleSettingsSave();
    }
  }

  private async refreshDashboard(): Promise<void> {
    if (!this.project) {
      this.dashboardView.setData(null, [], this.settings.recentProjects);
      return;
    }
    try {
      const cards = await invoke<DashboardCard[]>("get_project_dashboard", {
        rootPath: this.project.rootPath,
      });
      this.dashboardView.setData(this.project.rootName, cards, this.settings.recentProjects);
    } catch {
      this.dashboardView.setData(this.project.rootName, [], this.settings.recentProjects);
    }
  }

  private getActiveBaseDir(): string | null {
    const tab = this.getActiveTab();
    if (tab?.path) {
      return parentDirOf(tab.path);
    }
    return this.project?.rootPath ?? null;
  }

  private jumpToHeading(item: TocItem): void {
    if (this.viewMode === "preview" || this.viewMode === "split") {
      this.preview.scrollToAnchor(item.id);
    }
    if (this.viewMode === "code" || this.viewMode === "split") {
      this.editor.scrollToLine(item.line);
      this.expectedEditorScrollTop = this.editor.getScrollTop();
    }
  }

  private initSyncedScroll(): void {
    const editorScroll = this.editor.getScrollDOM();
    const previewScroll = this.preview.getScrollContainer();

    const handleScroll = (source: "editor" | "preview"): void => {
      const scrollTop =
        source === "editor" ? this.editor.getScrollTop() : this.preview.getScrollTop();
      const expected =
        source === "editor" ? this.expectedEditorScrollTop : this.expectedPreviewScrollTop;
      if (expected !== null) {
        if (Math.abs(scrollTop - expected) < 1) {
          if (source === "editor") {
            this.expectedEditorScrollTop = null;
          } else {
            this.expectedPreviewScrollTop = null;
          }
          return;
        }
        if (source === "editor") {
          this.expectedEditorScrollTop = null;
        } else {
          this.expectedPreviewScrollTop = null;
        }
      }

      this.pendingScrollSource = source;
      if (this.scrollSyncFrame !== null) {
        return;
      }
      this.scrollSyncFrame = window.requestAnimationFrame(() => {
        this.scrollSyncFrame = null;
        const syncSource = this.pendingScrollSource;
        this.pendingScrollSource = null;
        if (!syncSource) {
          return;
        }

        const topLine =
          syncSource === "editor"
            ? this.editor.getTopVisibleLine()
            : this.preview.getTopVisibleLine();
        this.tocSidebar.setActiveLine(topLine);
        if (this.viewMode !== "split") {
          return;
        }
        if (syncSource === "editor") {
          this.preview.scrollToSourceLine(topLine);
          this.expectedPreviewScrollTop = this.preview.getScrollTop();
        } else {
          this.editor.scrollToLine(topLine);
          this.expectedEditorScrollTop = this.editor.getScrollTop();
        }
      });
    };

    editorScroll.addEventListener("scroll", () => handleScroll("editor"), { passive: true });
    previewScroll.addEventListener("scroll", () => handleScroll("preview"), { passive: true });
  }

  private getMathRenderConfig(): MathRenderConfig {
    const projCfg = this.project
      ? this.settings.projectMathConfigs[this.project.rootPath]
      : undefined;
    return {
      mode: this.settings.mathEngine,
      builtinEngine: this.settings.builtinMathEngine,
      macros: projCfg?.macros ?? this.settings.globalMacros,
      preamble: projCfg?.preamble ?? this.settings.globalPreamble,
      texDetection: this.texDetection,
    };
  }

  private setMathBadge(label: string, variant: "builtin" | "native" | "warn"): void {
    this.mathBadgeButton.textContent = label;
    this.mathBadgeButton.dataset.variant = variant;
  }

  private refreshMathBadge(): void {
    const builtinLabel = this.settings.builtinMathEngine === "mathjax" ? "MathJax" : "KaTeX";
    const det = this.texDetection;

    if (this.settings.mathEngine === "builtin") {
      if (det?.available) {
        this.setMathBadge(`Math: ${builtinLabel} (${det.distribution} ready)`, "builtin");
      } else {
        this.setMathBadge(`Math: ${builtinLabel}`, "builtin");
      }
    } else if (this.settings.mathEngine === "native") {
      if (det?.available) {
        this.setMathBadge(`Math: ${det.distribution} (${det.preferredEngine})`, "native");
      } else {
        this.setMathBadge("Math: No TeX detected", "warn");
      }
    } else {
      if (det?.available) {
        this.setMathBadge(`Math: Auto (${det.distribution})`, "native");
      } else {
        this.setMathBadge(`Math: Auto (${builtinLabel})`, "builtin");
      }
    }
  }

  private openSettingsModal(initialSection: SettingsSection = "appearance"): void {
    this.settingsPreviewSnapshot = this.currentPreviewPatch();
    this.settingsModal.open({
      settings: this.settings,
      projectRoot: this.project?.rootPath ?? null,
      projectName: this.project?.rootName ?? null,
      detection: this.texDetection,
      settingsPath: this.settingsPath,
      initialSection,
    });
  }

  private currentPreviewPatch(): SettingsPreviewPatch {
    return {
      theme: this.settings.theme,
      fontFamily: this.settings.fontFamily,
      editorFontSize: this.settings.editorFontSize,
      previewFontSize: this.settings.previewFontSize,
      lineHeight: this.settings.lineHeight,
      contentWidth: this.settings.contentWidth,
      loadRemoteImages: this.settings.loadRemoteImages,
      rawHtmlPolicy: this.settings.rawHtmlPolicy,
    };
  }

  private previewSettings(patch: SettingsPreviewPatch): void {
    this.settings.theme = patch.theme;
    this.settings.fontFamily = patch.fontFamily;
    this.settings.editorFontSize = patch.editorFontSize;
    this.settings.previewFontSize = patch.previewFontSize;
    this.settings.lineHeight = patch.lineHeight;
    this.settings.contentWidth = patch.contentWidth;
    this.settings.loadRemoteImages = patch.loadRemoteImages;
    this.settings.rawHtmlPolicy = patch.rawHtmlPolicy;

    applyAppearanceSettings(this.settings);
    this.preview.setLoadRemoteImages(patch.loadRemoteImages);

    const active = this.getActiveTab();
    if (active) {
      if (this.viewMode === "code") {
        this.previewDirtyInCodeMode = true;
      } else {
        this.scheduleRender(active.content);
      }
    }
  }

  private cancelSettingsPreview(): void {
    if (!this.settingsPreviewSnapshot) {
      return;
    }
    this.settings.theme = this.settingsPreviewSnapshot.theme;
    this.settings.fontFamily = this.settingsPreviewSnapshot.fontFamily;
    this.settings.editorFontSize = this.settingsPreviewSnapshot.editorFontSize;
    this.settings.previewFontSize = this.settingsPreviewSnapshot.previewFontSize;
    this.settings.lineHeight = this.settingsPreviewSnapshot.lineHeight;
    this.settings.contentWidth = this.settingsPreviewSnapshot.contentWidth;
    this.settings.loadRemoteImages = this.settingsPreviewSnapshot.loadRemoteImages;
    this.settings.rawHtmlPolicy = this.settingsPreviewSnapshot.rawHtmlPolicy;
    this.settingsPreviewSnapshot = null;

    applyAppearanceSettings(this.settings);
    this.preview.setLoadRemoteImages(this.settings.loadRemoteImages);

    const active = this.getActiveTab();
    if (active && this.viewMode !== "code") {
      this.scheduleRender(active.content);
    }
  }

  private applySettingsPatch(patch: SettingsPatch): void {
    const prevThemeMode = document.documentElement.dataset.themeMode;
    const prevLoadRemote = this.settings.loadRemoteImages;
    const prevRawHtmlPolicy = this.settings.rawHtmlPolicy;
    const prevLintRules = JSON.stringify(this.settings.lintRules ?? null);

    this.settings.mathEngine = patch.mathEngine;
    this.settings.builtinMathEngine = patch.builtinMathEngine;
    if (patch.scope === "project" && this.project) {
      this.settings.projectMathConfigs[this.project.rootPath] = {
        macros: patch.macros,
        preamble: patch.preamble,
      };
      this.settings.projectStyleConfigs[this.project.rootPath] = {
        previewStylesheet: patch.previewStylesheet,
        printStylesheet: patch.printStylesheet,
      };
    } else {
      this.settings.globalMacros = patch.macros;
      this.settings.globalPreamble = patch.preamble;
      this.settings.globalPreviewStylesheet = patch.previewStylesheet;
      this.settings.globalPrintStylesheet = patch.printStylesheet;
    }

    this.settings.theme = patch.theme;
    this.settings.fontFamily = patch.fontFamily;
    this.settings.editorFontSize = patch.editorFontSize;
    this.settings.previewFontSize = patch.previewFontSize;
    this.settings.lineHeight = patch.lineHeight;
    this.settings.contentWidth = patch.contentWidth;
    this.settings.autosave = patch.autosave;
    this.settings.showStartScreen = patch.showStartScreen;
    this.settings.loadRemoteImages = patch.loadRemoteImages;
    this.settings.rawHtmlPolicy = patch.rawHtmlPolicy;
    this.settings.lintRules = patch.lintRules;
    if (Object.keys(patch.themeOverrides).length > 0) {
      this.settings.themeOverrides[patch.resolvedThemeKey] = patch.themeOverrides;
    } else {
      delete this.settings.themeOverrides[patch.resolvedThemeKey];
    }

    applyAppearanceSettings(this.settings);
    this.preview.setLoadRemoteImages(this.settings.loadRemoteImages);
    this.refreshMathBadge();
    this.settingsPreviewSnapshot = null;

    if (patch.layoutPreset !== this.settings.layoutPreset) {
      void this.applyLayoutPreset(patch.layoutPreset, false);
    }

    this.scheduleSettingsSave();
    this.refreshCommands();
    void this.refreshProjectStylesheets();
    const active = this.getActiveTab();
    const themeModeChanged = prevThemeMode !== document.documentElement.dataset.themeMode;
    const lintChanged = prevLintRules !== JSON.stringify(this.settings.lintRules ?? null);
    if (
      active &&
      (themeModeChanged ||
        prevLoadRemote !== patch.loadRemoteImages ||
        prevRawHtmlPolicy !== patch.rawHtmlPolicy ||
        lintChanged)
    ) {
      void this.renderNow(active.content);
    }
  }

  private openTableDialog(): void {
    this.tableDialog.open({
      onInsert: (markdown) => this.editor.insertBlockAfterLine(markdown),
    });
  }

  private editTableAtCursor(): void {
    const lines = this.editor.getValue().split("\n");
    const table = findTableAtLine(lines, this.editor.getCursorLine() - 1);
    if (!table) {
      this.openTableDialog();
      return;
    }
    this.tableDialog.open({
      model: table.model,
      title: "Edit table",
      submitLabel: "Update",
      onInsert: (markdown) =>
        this.editor.replaceLines(table.startLine + 1, table.endLine + 1, markdown),
    });
  }

  private openLinkDialog(): void {
    const projectFiles = this.project
      ? this.project.allFiles.map((file) => ({
          path: file.path,
          relativePath: file.relativePath,
          name: file.name,
        }))
      : this.tabs
          .filter((tab): tab is TabDocument & { path: string } => tab.path !== null)
          .map((tab) => ({ path: tab.path, relativePath: tab.name, name: tab.name }));

    this.linkDialog.open(
      {
        selectionText: this.editor.getSelectionText(),
        currentDir: this.getActiveBaseDir(),
        projectFiles,
        headings: this.currentToc,
      },
      (markdown) => this.editor.insertInline(markdown),
    );
  }

  private openImageDialog(): void {
    this.imageDialog.open(
      {
        selectionText: this.editor.getSelectionText(),
        projectRoot: this.project?.rootPath ?? null,
        currentDir: this.getActiveBaseDir(),
      },
      (markdown) => this.editor.insertInline(markdown),
    );
  }

  private openCodeDialog(): void {
    const selection = this.editor.getSelectionText();
    const hasSelection = selection.length > 0;
    this.codeDialog.open({ selectionText: selection }, (result) => {
      if (hasSelection) {
        this.editor.insertInline(
          result.markdown,
          result.bodyOffset,
          result.bodyOffset + result.bodyLength,
        );
      } else {
        this.editor.insertBlockAfterLine(
          result.markdown,
          result.bodyOffset,
          result.bodyOffset + result.bodyLength,
        );
      }
    });
  }

  private openMathDialog(): void {
    const mathContext = this.editor.getMathContext();
    if (mathContext) {
      this.mathDialog.open(
        {
          tex: mathContext.tex,
          display: mathContext.display,
          editingExisting: true,
          selectionFrom: mathContext.selectionFrom,
          selectionTo: mathContext.selectionTo,
        },
        (result) => {
          this.editor.replaceRange(
            mathContext.from,
            mathContext.to,
            result.markdown,
          );
        },
      );
      return;
    }

    this.mathDialog.open({ tex: this.editor.getSelectionText() }, (result) => {
      if (result.display) {
        this.editor.insertBlockAfterLine(result.markdown);
      } else {
        this.editor.insertInline(result.markdown);
      }
    });
  }

  private async copyImageIntoProject(absolutePath: string): Promise<string | null> {
    if (!this.project) {
      return null;
    }
    try {
      const copied = await invoke<string>("copy_asset_to_project", {
        sourcePath: absolutePath,
        projectRoot: this.project.rootPath,
      });
      this.allowAssetDir(parentDirOf(copied));
      const baseDir = this.getActiveBaseDir() ?? this.project.rootPath;
      return relativePathFrom(baseDir, copied).replace(/\\/g, "/");
    } catch (error) {
      this.preview.showError(`Could not copy image into project: ${String(error)}`);
      return null;
    }
  }

  private allowAssetDir(dir: string | null): void {
    if (!dir) {
      return;
    }
    void invoke("allow_asset_directory", { path: dir }).catch(() => {
      // Static asset scope already covers the common case; ignore runtime failures.
    });
  }

  private async savePastedImage(file: File): Promise<string | null> {
    const baseDir = this.getActiveBaseDir();
    const root = this.project?.rootPath ?? baseDir;
    if (!root) {
      this.preview.showError("Save this document before pasting images.");
      return null;
    }
    try {
      const buffer = await file.arrayBuffer();
      const extension =
        (file.name.split(".").pop() || file.type.split("/").pop() || "png")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "") || "png";
      const saved = await invoke<string>("save_pasted_image", {
        rootPath: root,
        bytes: Array.from(new Uint8Array(buffer)),
        extension,
      });
      this.allowAssetDir(parentDirOf(saved));
      return relativePathFrom(baseDir ?? root, saved).replace(/\\/g, "/");
    } catch (error) {
      this.preview.showError(`Could not save pasted image: ${String(error)}`);
      return null;
    }
  }

  private openExportModal(): void {
    void this.exportModal.open({
      activeTab: this.getActiveTab(),
      project: this.project,
      openTabs: this.tabs,
    });
  }

  private async refreshProjectStylesheets(): Promise<void> {
    const styleCfg = this.project
      ? this.settings.projectStyleConfigs?.[this.project.rootPath]
      : undefined;
    const previewPath =
      styleCfg?.previewStylesheet || this.settings.globalPreviewStylesheet || null;
    const printPath =
      styleCfg?.printStylesheet || this.settings.globalPrintStylesheet || null;

    try {
      const loaded = await invoke<LoadedStylesheets>("load_project_stylesheets", {
        projectRoot: this.project?.rootPath ?? null,
        previewPath,
        printPath,
      });
      this.loadedStylesheets = loaded;
      this.applyHeadStylesheet("mdlab-project-preview-css", loaded.previewCss);
      this.applyHeadStylesheet("mdlab-project-print-css", loaded.printCss, "print");
    } catch {
      // Ignore transient stylesheet load errors.
    }
  }

  private applyHeadStylesheet(id: string, css: string | null, media?: string): void {
    let el = document.getElementById(id) as HTMLStyleElement | null;
    if (!css) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("style");
      el.id = id;
      if (media) {
        el.media = media;
      }
      document.head.appendChild(el);
    }
    el.textContent = css;
  }

  private combinedExportCss(): string | null {
    const parts: string[] = [];
    if (this.loadedStylesheets.previewCss) {
      parts.push(this.loadedStylesheets.previewCss);
    }
    if (this.loadedStylesheets.printCss) {
      parts.push(`@media print {\n${this.loadedStylesheets.printCss}\n}`);
    }
    return parts.length > 0 ? parts.join("\n\n") : null;
  }

  private printActiveDocument(): void {
    if (this.viewMode === "code") {
      this.setViewMode("preview", false);
    }
    window.setTimeout(() => {
      window.print();
    }, 80);
  }

  private async setupEventListeners(): Promise<void> {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    try {
      await listen<ExternalFileEvent>("fs:file-changed", (event) => {
        this.handleExternalFileEvent(event.payload);
      });

      await listen<ProjectTreeChangedEvent>("fs:tree-changed", (event) => {
        if (this.project && normalizePath(this.project.rootPath) === normalizePath(event.payload.rootPath)) {
          void this.refreshActiveProject();
        }
      });

      await listen<string[]>("app:open-files", (event) => {
        if (Array.isArray(event.payload) && event.payload.length > 0) {
          void this.openExternalLaunchFiles(event.payload);
        }
      });

      const appWindow = getCurrentWindow();
      await appWindow.onCloseRequested((event) => {
        if (this.allowWindowClose) {
          return;
        }
        const hasDirty = this.tabs.some((t) => t.isDirty);
        if (!hasDirty) {
          this.recordCurrentSession();
          void invoke("save_settings", { settings: this.settings }).catch(() => {});
          return;
        }
        event.preventDefault();
        if (!this.closePromptActive) {
          void this.confirmAndCloseWindow();
        }
      });
    } catch {
      // Browser preview runs without the Tauri runtime.
    }
  }

  private async confirmAndCloseWindow(): Promise<void> {
    this.closePromptActive = true;
    try {
      const dirtyNames = this.tabs.filter((t) => t.isDirty).map((t) => t.name).join(", ");
      const ok = await confirm(
        `You have unsaved changes in: ${dirtyNames}. Close MarkdownLab and discard changes?`,
        { title: "Unsaved Changes", kind: "warning" },
      );
      if (!ok) {
        return;
      }
      this.recordCurrentSession();
      try {
        await invoke("save_settings", { settings: this.settings });
      } catch {
        // Best effort on close.
      }
      this.allowWindowClose = true;
      try {
        await getCurrentWindow().destroy();
      } catch {
        await invoke("force_close_window");
      }
    } finally {
      this.closePromptActive = false;
    }
  }

  private getActiveTab(): TabDocument | null {
    if (!this.activeTabId) {
      return null;
    }
    return this.tabs.find((t) => t.id === this.activeTabId) ?? null;
  }

  private nextTabId(): string {
    this.tabCounter += 1;
    return `tab-${this.tabCounter}`;
  }

  private saveActiveTabViewState(): void {
    const current = this.getActiveTab();
    if (!current) {
      return;
    }
    current.editorState = this.editor.getState();
    current.previewScrollTop = this.preview.getScrollTop();
  }

  private activateTab(tabId: string): void {
    if (this.activeTabId === tabId) {
      return;
    }
    this.saveActiveTabViewState();
    const target = this.tabs.find((t) => t.id === tabId);
    if (!target) {
      return;
    }
    this.activeTabId = target.id;
    if (!target.editorState) {
      target.editorState = this.editor.createState(target.content);
    }
    this.editor.setState(target.editorState);

    this.refreshChrome();
    this.fileTree.setActiveFile(target.path);
    void this.renderNow(target.content, target.previewScrollTop);
    this.scheduleSettingsSave();
  }

  private addOrFocusTab(doc: Omit<TabDocument, "id" | "editorState" | "previewScrollTop">): void {
    if (doc.path) {
      const existing = this.tabs.find(
        (t) => t.path !== null && normalizePath(t.path) === normalizePath(doc.path!),
      );
      if (existing) {
        this.activateTab(existing.id);
        return;
      }
    }

    this.saveActiveTabViewState();
    const tab: TabDocument = {
      ...doc,
      id: this.nextTabId(),
      editorState: this.editor.createState(doc.content),
      previewScrollTop: 0,
    };
    this.tabs.push(tab);
    this.activeTabId = tab.id;
    this.editor.setState(tab.editorState!);
    this.refreshChrome();
    this.fileTree.setActiveFile(tab.path);
    void this.renderNow(tab.content, 0);
    void this.syncWatches();
    this.scheduleSettingsSave();
  }

  private async openTemplateDialog(): Promise<void> {
    try {
      const catalog = await invoke<TemplateCatalog>("get_document_templates", {
        projectRoot: this.project?.rootPath ?? null,
      });
      this.templateDialog.open(
        {
          templates: catalog.templates,
          existingIds: catalog.existingIds,
          hasProject: this.project !== null,
        },
        async (req) => {
          try {
            const created = await invoke<ScaffoldedDocument>("create_document_from_template", {
              projectRoot: this.project?.rootPath ?? null,
              relativePath: this.project ? req.relativePath : null,
              req: {
                resourceType: req.resourceType,
                title: req.title,
                subject: req.subject,
                topic: req.topic,
                slug: req.slug,
                description: req.description || null,
                language: "en",
              },
            });
            if (this.settings.layoutPreset === "dashboard") {
              await this.applyLayoutPreset(this.lastNonDashboardPreset, true);
            }
            if (this.project) {
              await this.refreshActiveProject();
              const fullPath = joinPath(this.project.rootPath, req.relativePath || created.suggestedRelativePath);
              await this.openFileByPath(fullPath, true);
            } else {
              this.addOrFocusTab({
                path: null,
                name: `${created.slug}.md`,
                content: created.content,
                savedContent: "",
                isDirty: true,
                isSample: false,
                externalChange: null,
              });
            }
            if (this.viewMode !== "preview") {
              this.editor.focus();
            }
            return null;
          } catch (err) {
            return String(err);
          }
        },
      );
    } catch (err) {
      this.preview.showError(`Could not load templates: ${String(err)}`);
    }
  }

  private newTab(): void {
    if (this.settings.layoutPreset === "dashboard") {
      void this.applyLayoutPreset(this.lastNonDashboardPreset, true);
    }
    this.addOrFocusTab({
      path: null,
      name: "Untitled.md",
      content: "# Untitled\n\n",
      savedContent: "",
      isDirty: false,
      isSample: false,
      externalChange: null,
    });
    if (this.viewMode !== "preview") {
      this.editor.focus();
    }
  }

  private async openSampleTab(): Promise<void> {
    if (this.settings.layoutPreset === "dashboard") {
      await this.applyLayoutPreset(this.lastNonDashboardPreset, true);
    }
    const existingSample = this.tabs.find((t) => t.isSample);
    if (existingSample) {
      this.activateTab(existingSample.id);
      return;
    }
    const sample = await invoke<string>("get_sample_markdown");
    this.addOrFocusTab({
      path: null,
      name: "sample.md",
      content: sample,
      savedContent: sample,
      isDirty: false,
      isSample: true,
      externalChange: null,
    });
  }

  private async openFileDialog(): Promise<void> {
    const selected = await open({
      multiple: true,
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "mdx", "txt"] }],
    });
    if (!selected) {
      return;
    }
    if (this.settings.layoutPreset === "dashboard") {
      await this.applyLayoutPreset(this.lastNonDashboardPreset, true);
    }
    const paths = Array.isArray(selected) ? selected : [selected];
    for (const p of paths) {
      await this.openFileByPath(p, true);
    }
  }

  private async openFileByPath(path: string, reportErrors = true): Promise<boolean> {
    const existing = this.tabs.find(
      (t) => t.path !== null && normalizePath(t.path) === normalizePath(path),
    );
    if (existing) {
      this.activateTab(existing.id);
      return true;
    }

    try {
      const file = await invoke<FileData>("read_markdown_file", { path });
      this.allowAssetDir(parentDirOf(file.path));
      this.settings.recentFiles = upsertRecentFile(this.settings.recentFiles ?? [], file.path);
      this.addOrFocusTab({
        path: file.path,
        name: file.name,
        content: file.content,
        savedContent: file.content,
        isDirty: false,
        isSample: false,
        externalChange: null,
      });
      this.scheduleSettingsSave();
      return true;
    } catch (err) {
      if (reportErrors) {
        this.preview.showError(String(err));
      }
      return false;
    }
  }

  private async openFolderDialog(): Promise<void> {
    const selected = await open({
      directory: true,
      multiple: false,
    });
    if (!selected || Array.isArray(selected)) {
      return;
    }
    await this.openProjectFolder(selected, true);
  }

  private async openProjectFolder(folderPath: string, restoreSession: boolean): Promise<boolean> {
    if (this.project && normalizePath(this.project.rootPath) === normalizePath(folderPath)) {
      return true;
    }

    const dirtyTabs = this.tabs.filter((t) => t.isDirty);
    if (dirtyTabs.length > 0 && this.tabs.length > 0) {
      const ok = await confirm(
        `Discard unsaved changes in ${dirtyTabs.map((t) => t.name).join(", ")} and switch project?`,
        { title: "Switch Project", kind: "warning" },
      );
      if (!ok) {
        this.ribbon.setRecentProjects(this.settings.recentProjects, this.project?.rootPath ?? null);
        return false;
      }
    }

    this.recordCurrentSession();

    try {
      const scanned = await invoke<ProjectTree>("scan_project", { rootPath: folderPath });
      this.project = scanned;
      this.allowAssetDir(scanned.rootPath);

      this.settings.recentProjects = [
        scanned.rootPath,
        ...this.settings.recentProjects.filter((p) => normalizePath(p) !== normalizePath(scanned.rootPath)),
      ].slice(0, 15);
      this.settings.recentProjectTimestamps = {
        ...(this.settings.recentProjectTimestamps ?? {}),
        [scanned.rootPath]: Date.now(),
      };
      this.settings.lastProject = scanned.rootPath;

      this.fileTree.setProject(scanned, this.settings.recentProjects);
      this.ribbon.setRecentProjects(this.settings.recentProjects, scanned.rootPath);

      this.tabs = [];
      this.activeTabId = null;

      if (restoreSession) {
        const session = this.settings.projectSessions[scanned.rootPath];
        if (session && session.openTabs.length > 0) {
          for (const tabPath of session.openTabs) {
            await this.openFileByPath(tabPath, false);
          }
          if (session.activeTab) {
            const match = this.tabs.find(
              (t) => t.path && normalizePath(t.path) === normalizePath(session.activeTab!),
            );
            if (match) {
              this.activateTab(match.id);
            }
          }
        }
      }

      if (this.tabs.length === 0 && scanned.files.length > 0) {
        await this.openFileByPath(scanned.files[0].path, false);
      }

      this.refreshChrome();
      await this.syncWatches();
      await this.refreshProjectStylesheets();
      if (this.settings.layoutPreset === "dashboard") {
        await this.refreshDashboard();
      }
      this.scheduleSettingsSave();
      return true;
    } catch (err) {
      this.preview.showError(`Could not open project folder: ${String(err)}`);
      return false;
    }
  }

  private async closeProjectFolder(): Promise<void> {
    if (!this.project) {
      return;
    }

    const dirtyTabs = this.tabs.filter((t) => t.isDirty);
    if (dirtyTabs.length > 0) {
      const ok = await confirm(
        `Discard unsaved changes in ${dirtyTabs.map((t) => t.name).join(", ")} and close workspace?`,
        { title: "Close Workspace", kind: "warning" },
      );
      if (!ok) {
        return;
      }
    }

    this.recordCurrentSession();
    this.project = null;
    this.settings.lastProject = null;
    this.tabs = [];
    this.activeTabId = null;

    this.fileTree.setProject(null, this.settings.recentProjects);
    this.ribbon.setRecentProjects(this.settings.recentProjects, null);

    this.editor.setState(this.editor.createState(""));
    this.fileTree.setActiveFile(null);
    this.tocSidebar.setItems([]);
    this.preview.setWarnings([]);
    void this.preview.updateHtml(
      "<p><em>Workspace closed. Open another folder or press Ctrl+N to start a note.</em></p>",
      this.getMathRenderConfig(),
      null,
      false,
    );

    if (this.settings.layoutPreset === "dashboard") {
      await this.applyLayoutPreset(this.lastNonDashboardPreset, true);
    }

    this.refreshChrome();
    await this.syncWatches();
    await this.refreshProjectStylesheets();
    this.scheduleSettingsSave();
  }

  private async revealActiveWorkspace(): Promise<void> {
    if (!this.project) {
      return;
    }
    try {
      await invoke("open_folder_in_file_manager", { path: this.project.rootPath });
    } catch (err) {
      this.preview.showError(`Could not reveal workspace folder: ${String(err)}`);
    }
  }

  private removeRecentProject(projectPath: string): void {
    const norm = normalizePath(projectPath);
    this.settings.recentProjects = this.settings.recentProjects.filter(
      (p) => normalizePath(p) !== norm,
    );
    this.fileTree.setProject(this.project, this.settings.recentProjects);
    this.ribbon.setRecentProjects(this.settings.recentProjects, this.project?.rootPath ?? null);
    this.syncStartScreen();
    this.scheduleSettingsSave();
  }

  private clearRecentProjects(): void {
    this.settings.recentProjects = this.project ? [this.project.rootPath] : [];
    this.fileTree.setProject(this.project, this.settings.recentProjects);
    this.ribbon.setRecentProjects(this.settings.recentProjects, this.project?.rootPath ?? null);
    this.syncStartScreen();
    this.scheduleSettingsSave();
  }

  private removeRecentFileEntry(filePath: string): void {
    this.settings.recentFiles = removeRecentFile(this.settings.recentFiles ?? [], filePath);
    this.syncStartScreen();
    this.scheduleSettingsSave();
  }

  private async openFileAndScroll(path: string, line?: number): Promise<void> {
    const opened = await this.openFileByPath(path, true);
    if (opened && line && line > 0) {
      this.editor.scrollToLine(line);
      this.preview.scrollToSourceLine(line);
    }
  }

  private async validateActiveProject(): Promise<void> {
    if (!this.project) {
      return;
    }
    try {
      if (!this.settings.sidebarVisible) {
        this.settings.sidebarVisible = true;
        this.applySidebarState();
        this.refreshCommands();
      }
      const report = await invoke<WorkspaceValidationReport>("validate_project", {
        rootPath: this.project.rootPath,
        rawHtmlPolicy: this.settings.rawHtmlPolicy,
        lintRules: this.settings.lintRules ?? null,
      });
      this.fileTree.setValidationReport(report);
    } catch (err) {
      this.preview.showError(`Workspace validation failed: ${String(err)}`);
    }
  }

  private async toggleValidationPanel(): Promise<void> {
    if (!this.project) {
      return;
    }
    if (!this.fileTree.hasValidationReport()) {
      await this.validateActiveProject();
      return;
    }
    const visible = this.fileTree.toggleValidationPanelVisible();
    if (visible && !this.settings.sidebarVisible) {
      this.settings.sidebarVisible = true;
      this.applySidebarState();
      this.refreshCommands();
    }
  }

  private async refreshActiveProject(): Promise<void> {
    if (!this.project) {
      return;
    }
    try {
      const scanned = await invoke<ProjectTree>("scan_project", {
        rootPath: this.project.rootPath,
      });
      this.project = scanned;
      this.fileTree.setProject(scanned, this.settings.recentProjects);
      if (this.settings.layoutPreset === "dashboard") {
        await this.refreshDashboard();
      }
    } catch {
      // Ignore transient refresh failures.
    }
  }

  private async createFileInProject(relativeName: string): Promise<void> {
    if (!this.project) {
      return;
    }
    const cleanRel = /\.(md|markdown|mdx)$/i.test(relativeName)
      ? relativeName
      : `${relativeName}.md`;
    const fullPath = joinPath(this.project.rootPath, cleanRel);
    const title = cleanRel.split("/").pop()?.replace(/\.(md|markdown|mdx)$/i, "") ?? "Note";
    try {
      const created = await invoke<FileData>("create_markdown_file", {
        path: fullPath,
        content: `# ${title}\n\n`,
      });
      await this.refreshActiveProject();
      this.addOrFocusTab({
        path: created.path,
        name: created.name,
        content: created.content,
        savedContent: created.content,
        isDirty: false,
        isSample: false,
        externalChange: null,
      });
      this.editor.focus();
    } catch (err) {
      this.preview.showError(String(err));
    }
  }

  private async closeTab(tabId: string): Promise<void> {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) {
      return;
    }
    const tab = this.tabs[idx];
    if (tab.isDirty) {
      const ok = await confirm(`"${tab.name}" has unsaved changes. Close anyway?`, {
        title: "Unsaved Changes",
        kind: "warning",
      });
      if (!ok) {
        return;
      }
    }

    this.tabs.splice(idx, 1);

    if (this.activeTabId === tabId) {
      const next = this.tabs[idx] ?? this.tabs[idx - 1] ?? null;
      this.activeTabId = next ? next.id : null;
      if (next) {
        if (!next.editorState) {
          next.editorState = this.editor.createState(next.content);
        }
        this.editor.setState(next.editorState);
        this.fileTree.setActiveFile(next.path);
        void this.renderNow(next.content, next.previewScrollTop);
      } else {
        this.editor.setState(this.editor.createState(""));
        this.fileTree.setActiveFile(null);
        this.tocSidebar.setItems([]);
        void this.preview.updateHtml(
          "<p><em>No file open. Open a file from the sidebar or press Ctrl+N.</em></p>",
          this.getMathRenderConfig(),
          null,
          false,
        );
      }
    }

    this.refreshChrome();
    void this.syncWatches();
    this.scheduleSettingsSave();
  }

  private async saveActiveTab(forceSaveAs: boolean): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) {
      return;
    }
    await this.saveTab(tab, forceSaveAs);
  }

  private async saveTab(tab: TabDocument, forceSaveAs: boolean): Promise<void> {
    let targetPath = forceSaveAs ? null : tab.path;
    if (!targetPath) {
      const chosen = await save({
        defaultPath: this.project ? joinPath(this.project.rootPath, tab.name) : tab.name,
        filters: [{ name: "Markdown", extensions: ["md", "markdown", "mdx"] }],
      });
      if (!chosen) {
        return;
      }
      targetPath = chosen;
    }

    try {
      const saved = await invoke<FileData>("write_markdown_file", {
        path: targetPath,
        content: tab.content,
      });
      tab.path = saved.path;
      tab.name = saved.name;
      tab.savedContent = saved.content;
      tab.isDirty = false;
      tab.isSample = false;
      tab.externalChange = null;
      this.allowAssetDir(parentDirOf(saved.path));
      this.settings.recentFiles = upsertRecentFile(this.settings.recentFiles ?? [], saved.path);
      this.refreshChrome();
      this.fileTree.setActiveFile(tab.path);
      void this.syncWatches();
      if (this.project) {
        void this.refreshActiveProject();
      }
      this.scheduleSettingsSave();
    } catch (err) {
      this.preview.showError(String(err));
    }
  }

  private handleEditorChange(value: string): void {
    const tab = this.getActiveTab();
    if (!tab) {
      return;
    }
    tab.content = value;
    tab.isDirty = tab.path !== null
      ? value !== tab.savedContent
      : value.length > 0 && value !== tab.savedContent;

    this.refreshChrome();
    if (this.viewMode === "code") {
      this.previewDirtyInCodeMode = true;
    } else {
      this.scheduleRender(value);
    }

    if (this.settings.autosave && tab.path !== null && tab.isDirty) {
      this.scheduleAutosave(tab.id);
    }
  }

  private scheduleRender(markdown: string): void {
    if (this.renderTimer !== null) {
      window.clearTimeout(this.renderTimer);
    }
    const len = markdown.length;
    const delay = len > 1_000_000 ? 600 : len > 250_000 ? 300 : DEBOUNCE_RENDER_MS;
    this.renderTimer = window.setTimeout(() => {
      this.renderTimer = null;
      void this.renderNow(markdown);
    }, delay);
  }

  private async renderNow(markdown: string, restoreScrollTop?: number): Promise<void> {
    if (this.preview.isEditingTable()) {
      this.pendingPreviewMarkdown = markdown;
      return;
    }
    const seq = ++this.renderSeq;
    const activeTab = this.getActiveTab();
    try {
      const [result, diagnostics] = await Promise.all([
        invoke<RenderResult>("render_markdown", {
          markdown,
          rawHtmlPolicy: this.settings.rawHtmlPolicy,
          filePath: activeTab?.path ?? activeTab?.name ?? null,
        }),
        invoke<WorkspaceIssue[]>("check_document_diagnostics", {
          markdown,
          filePath: activeTab?.path ?? activeTab?.name ?? null,
          projectRoot: this.project?.rootPath ?? null,
          lintRules: this.settings.lintRules ?? null,
        }).catch(() => [] as WorkspaceIssue[]),
      ]);
      if (seq !== this.renderSeq) {
        return;
      }
      this.currentToc = result.toc;
      this.tocSidebar.setItems(result.toc);
      const previewWarnings = [
        ...result.rawHtmlWarnings.map((w) => w.message),
        ...diagnostics.map((d) => (d.line ? `Line ${d.line}: ${d.message}` : d.message)),
      ];
      this.preview.setWarnings(previewWarnings);
      const mathCfg = this.getMathRenderConfig();
      mathCfg.segmentLines = new Map(result.mathSegments.map((s) => [s.id, s.line]));
      const baseDir = this.getActiveBaseDir();
      const projectRoot = this.project?.rootPath ?? null;
      if (restoreScrollTop !== undefined) {
        await this.preview.updateHtml(result.html, mathCfg, baseDir, false, projectRoot);
        this.preview.setScrollTop(restoreScrollTop);
      } else {
        await this.preview.updateHtml(result.html, mathCfg, baseDir, true, projectRoot);
      }
      this.statusStatsEl.textContent =
        `${result.lineCount} lines · ${result.wordCount} words · ${result.mathSegments.length} math · View: ${this.viewMode}`;
    } catch (err) {
      if (seq === this.renderSeq) {
        this.preview.showError(String(err));
      }
    }
  }

  private scheduleAutosave(tabId: string): void {
    if (this.autosaveTimer !== null) {
      window.clearTimeout(this.autosaveTimer);
    }
    this.autosaveTimer = window.setTimeout(() => {
      this.autosaveTimer = null;
      const target = this.tabs.find((t) => t.id === tabId);
      if (target && target.path && target.isDirty) {
        void this.saveTab(target, false);
      }
    }, AUTOSAVE_DELAY_MS);
  }

  private handleExternalFileEvent(ev: ExternalFileEvent): void {
    const target = this.tabs.find(
      (t) => t.path !== null && normalizePath(t.path) === normalizePath(ev.path),
    );
    if (!target) {
      return;
    }
    if (ev.kind === "removed") {
      target.externalChange = "removed";
    } else if (ev.kind === "modified" || ev.kind === "created") {
      target.externalChange = "modified";
    }
    this.refreshChrome();
  }

  private async reloadActiveTabFromDisk(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || !tab.path) {
      return;
    }
    if (tab.isDirty) {
      const ok = await confirm(
        `"${tab.name}" also has unsaved local edits. Reload from disk and lose local edits?`,
        { title: "Reload File", kind: "warning" },
      );
      if (!ok) {
        return;
      }
    }
    try {
      const file = await invoke<FileData>("read_markdown_file", { path: tab.path });
      tab.content = file.content;
      tab.savedContent = file.content;
      tab.isDirty = false;
      tab.externalChange = null;
      tab.editorState = this.editor.createState(file.content);
      this.editor.setState(tab.editorState);
      this.refreshChrome();
      void this.renderNow(file.content);
    } catch (err) {
      this.preview.showError(String(err));
    }
  }

  private dismissExternalBanner(): void {
    const tab = this.getActiveTab();
    if (!tab) {
      return;
    }
    tab.externalChange = null;
    this.refreshChrome();
  }

  private openQuickSwitcher(): void {
    const openPaths = new Set(
      this.tabs.filter((t) => t.path !== null).map((t) => normalizePath(t.path!)),
    );
    const items: QuickSwitcherItem[] = [];

    if (this.project) {
      for (const file of this.project.files) {
        items.push({
          name: file.name,
          subtitle: file.relativePath,
          path: file.path,
          isOpen: openPaths.has(normalizePath(file.path)),
        });
      }
    } else {
      for (const tab of this.tabs) {
        if (tab.path) {
          items.push({
            name: tab.name,
            subtitle: tab.path,
            path: tab.path,
            isOpen: true,
          });
        }
      }
    }

    this.quickSwitcher.open(items);
  }

  private async syncWatches(): Promise<void> {
    const openFiles = this.tabs
      .map((t) => t.path)
      .filter((p): p is string => p !== null);
    try {
      await invoke("update_watches", {
        projectRoot: this.project?.rootPath ?? null,
        openFiles,
      });
    } catch {
      // Non-fatal if watch fails on unsupported path.
    }
  }

  private recordCurrentSession(): void {
    const openPaths = this.tabs
      .map((t) => t.path)
      .filter((p): p is string => p !== null);
    const activePath = this.getActiveTab()?.path ?? null;

    if (this.project) {
      this.settings.projectSessions[this.project.rootPath] = {
        openTabs: openPaths,
        activeTab: activePath,
      };
    } else {
      this.settings.looseTabs = openPaths;
      this.settings.looseActiveTab = activePath;
    }
  }

  private scheduleSettingsSave(): void {
    this.recordCurrentSession();
    if (this.settingsTimer !== null) {
      window.clearTimeout(this.settingsTimer);
    }
    this.settingsTimer = window.setTimeout(() => {
      this.settingsTimer = null;
      void invoke("save_settings", { settings: this.settings }).catch(() => {});
    }, SETTINGS_SAVE_DELAY_MS);
  }

  private syncStartScreen(): void {
    const isDashboard = this.settings.layoutPreset === "dashboard";
    const showStart = !isDashboard && this.tabs.length === 0;
    this.tabBar.element.classList.toggle("hidden", isDashboard || showStart);
    this.workspaceMain.classList.toggle("hidden", isDashboard || showStart);
    this.startScreen.setVisible(showStart);
    if (showStart) {
      this.externalBanner.classList.add("hidden");
      this.startScreen.setData({
        recentProjects: this.settings.recentProjects,
        recentProjectTimestamps: this.settings.recentProjectTimestamps,
        recentFiles: this.settings.recentFiles,
      });
    }
  }

  private refreshChrome(): void {
    const tab = this.getActiveTab();
    this.refreshCommands();
    this.tabBar.render(this.tabs, this.activeTabId);
    this.syncStartScreen();

    if (!tab) {
      this.ribbon.updateDocumentInfo("No file open", null, false, false);
      this.externalBanner.classList.add("hidden");
      this.statusLeft.textContent = this.project ? `Project: ${this.project.rootName}` : "No file open";
      document.title = "MarkdownLab";
      return;
    }

    this.ribbon.updateDocumentInfo(tab.name, tab.path, tab.isDirty, tab.isSample);
    const locationLabel = tab.path ?? (tab.isSample ? "Bundled sample.md" : "Unsaved tab");
    this.statusLeft.textContent = tab.isDirty ? `${locationLabel} (modified)` : locationLabel;
    document.title = `${tab.isDirty ? "● " : ""}${tab.name} — MarkdownLab`;

    if (tab.externalChange === "modified") {
      this.externalBannerText.textContent = `"${tab.name}" was modified externally on disk.`;
      this.externalReloadBtn.hidden = false;
      this.externalBanner.classList.remove("hidden");
    } else if (tab.externalChange === "removed") {
      this.externalBannerText.textContent = `"${tab.name}" was removed or renamed on disk.`;
      this.externalReloadBtn.hidden = true;
      this.externalBanner.classList.remove("hidden");
    } else {
      this.externalBanner.classList.add("hidden");
    }
  }

  private toggleSidebar(): void {
    this.settings.sidebarVisible = !this.settings.sidebarVisible;
    this.applySidebarState();
    this.scheduleSettingsSave();
  }

  private applySidebarState(): void {
    const visible = this.settings.sidebarVisible;
    this.fileTree.element.classList.toggle("hidden", !visible);
    this.sidebarDivider.classList.toggle("hidden", !visible);
    this.fileTree.element.style.width = `${this.settings.sidebarWidth}px`;
    this.refreshCommands();
  }

  private toggleToc(): void {
    this.settings.tocVisible = !this.settings.tocVisible;
    this.applyTocState();
    this.scheduleSettingsSave();
  }

  private applyTocState(): void {
    const visible = this.settings.tocVisible;
    this.tocSidebar.element.classList.toggle("hidden", !visible);
    this.tocDivider.classList.toggle("hidden", !visible);
    this.tocSidebar.element.style.width = `${this.settings.tocWidth}px`;
    this.refreshCommands();
  }

  private toggleAutosave(): void {
    this.settings.autosave = !this.settings.autosave;
    this.scheduleSettingsSave();
    this.refreshCommands();
  }

  private setLintRule(rule: keyof LintRuleConfig, value: boolean): void {
    this.settings.lintRules = { ...this.settings.lintRules, [rule]: value } as LintRuleConfig;
    this.scheduleSettingsSave();
    const active = this.getActiveTab();
    if (active) {
      void this.renderNow(active.content);
    }
    this.refreshCommands();
  }

  private toggleSplitOrientation(): void {
    const next: SplitOrientation =
      this.settings.splitOrientation === "vertical" ? "horizontal" : "vertical";
    this.setSplitOrientation(next, true);
  }

  private setSplitOrientation(orientation: SplitOrientation, persist: boolean): void {
    this.settings.splitOrientation = orientation;
    this.workspaceMain.classList.toggle("split-horizontal", orientation === "horizontal");
    this.splitDivider.setAttribute(
      "aria-orientation",
      orientation === "vertical" ? "vertical" : "horizontal",
    );
    this.applySplitFlex();
    this.refreshCommands();
    if (persist) {
      this.scheduleSettingsSave();
    }
  }

  private setViewMode(mode: ViewMode, persist = true): void {
    if (this.settings.layoutPreset === "dashboard") {
      this.settings.layoutPreset = this.lastNonDashboardPreset;
      document.body.dataset.preset = this.settings.layoutPreset;
      this.tabBar.element.classList.remove("hidden");
      this.workspaceMain.classList.remove("hidden");
      this.dashboardView.setVisible(false);
    }

    this.settings.viewMode = mode;

    const showEditor = mode === "code" || mode === "split";
    const showPreview = mode === "preview" || mode === "split";

    this.editorPane.classList.toggle("hidden", !showEditor);
    this.previewPane.classList.toggle("hidden", !showPreview);
    this.splitDivider.classList.toggle("hidden", mode !== "split");

    this.applySplitFlex();
    if (showPreview && this.previewDirtyInCodeMode) {
      this.previewDirtyInCodeMode = false;
      const active = this.getActiveTab();
      if (active) {
        void this.renderNow(active.content);
      }
    }
    if (showEditor && !this.quickSwitcher.isOpen() && !this.settingsModal.isOpen()) {
      this.editor.focus();
    }
    this.refreshCommands();
    if (persist) {
      this.scheduleSettingsSave();
    }
  }

  private get viewMode(): ViewMode {
    return this.settings.viewMode;
  }

  private applySplitFlex(): void {
    if (this.viewMode === "split") {
      this.editorPane.style.flex = `0 0 ${this.splitRatio * 100}%`;
      this.previewPane.style.flex = "1 1 0%";
    } else {
      this.editorPane.style.flex = "1 1 0%";
      this.previewPane.style.flex = "1 1 0%";
    }
  }

  private initSidebarResize(): void {
    let dragging = false;
    this.sidebarDivider.addEventListener("mousedown", (e) => {
      e.preventDefault();
      dragging = true;
      this.sidebarDivider.classList.add("dragging");
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) {
        return;
      }
      const nextWidth = Math.min(480, Math.max(170, Math.round(e.clientX)));
      this.settings.sidebarWidth = nextWidth;
      this.fileTree.element.style.width = `${nextWidth}px`;
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) {
        return;
      }
      dragging = false;
      this.sidebarDivider.classList.remove("dragging");
      this.scheduleSettingsSave();
    });
  }

  private initTocResize(): void {
    let dragging = false;
    this.tocDivider.addEventListener("mousedown", (e) => {
      e.preventDefault();
      dragging = true;
      this.tocDivider.classList.add("dragging");
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) {
        return;
      }
      const nextWidth = Math.min(420, Math.max(160, Math.round(window.innerWidth - e.clientX)));
      this.settings.tocWidth = nextWidth;
      this.tocSidebar.element.style.width = `${nextWidth}px`;
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) {
        return;
      }
      dragging = false;
      this.tocDivider.classList.remove("dragging");
      this.scheduleSettingsSave();
    });
  }

  private initSplitDrag(): void {
    let dragging = false;

    this.splitDivider.addEventListener("mousedown", (e) => {
      e.preventDefault();
      dragging = true;
      this.splitDivider.classList.add("dragging");
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) {
        return;
      }
      const rect = this.workspaceMain.getBoundingClientRect();
      if (this.settings.splitOrientation === "vertical") {
        if (rect.width <= 0) {
          return;
        }
        this.splitRatio = Math.min(0.8, Math.max(0.2, (e.clientX - rect.left) / rect.width));
      } else {
        if (rect.height <= 0) {
          return;
        }
        this.splitRatio = Math.min(0.8, Math.max(0.2, (e.clientY - rect.top) / rect.height));
      }
      this.applySplitFlex();
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) {
        return;
      }
      dragging = false;
      this.splitDivider.classList.remove("dragging");
    });
  }

  private initKeyboardShortcuts(): void {
    window.addEventListener("keydown", (e) => {
      if (document.querySelector(".modal-backdrop:not(.hidden)")) {
        return;
      }
      if (e.key === "F6" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        this.ribbon.focusActiveTab();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) {
        return;
      }
      const command = this.commands.findByKey(e);
      if (!command) {
        return;
      }
      e.preventDefault();
      this.commands.execute(command.id);
    });
  }
}

const appRoot = document.getElementById("app");
if (appRoot) {
  const app = new MarkdownLabApp(appRoot);
  void app.init();
}
