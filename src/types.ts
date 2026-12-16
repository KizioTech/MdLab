import type { EditorState } from "@codemirror/state";

export type ViewMode = "code" | "split" | "preview";
export type SplitOrientation = "vertical" | "horizontal";
export type LayoutPreset = "writer" | "developer" | "reader" | "dashboard";
export type ThemeId =
  | "system"
  | "light"
  | "dark"
  | "solarized-light"
  | "solarized-dark"
  | "dracula"
  | "nord"
  | "sepia"
  | "high-contrast";
export type FontFamilyChoice = "sans" | "serif" | "mono";
export type MathEngineMode = "builtin" | "native" | "auto";
export type BuiltinMathEngine = "katex" | "mathjax";
export type RawHtmlPolicy = "allow" | "warn" | "reject";

export interface RawHtmlWarning {
  file: string | null;
  line: number;
  snippet: string;
  message: string;
}

export interface MathSegment {
  id: number;
  tex: string;
  display: boolean;
  line: number;
}

export interface MathRenderIssue {
  id: number;
  line: number;
  tex: string;
  display: boolean;
  engine: string;
  message: string;
}

export interface TocItem {
  level: number;
  text: string;
  id: string;
  line: number;
}

export interface FrontMatterEntry {
  key: string;
  values: string[];
  isList: boolean;
}

export interface StructuredBlockIssue {
  language: string;
  line: number;
  message: string;
}

export interface RenderResult {
  html: string;
  mathSegments: MathSegment[];
  toc: TocItem[];
  frontMatter: FrontMatterEntry[];
  structuredIssues: StructuredBlockIssue[];
  rawHtmlWarnings: RawHtmlWarning[];
  mathIssues: MathRenderIssue[];
  wordCount: number;
  charCount: number;
  lineCount: number;
}

export interface FileData {
  path: string;
  name: string;
  content: string;
  modifiedMs: number | null;
}

export interface TreeNode {
  name: string;
  path: string;
  relativePath: string;
  isDir: boolean;
  children: TreeNode[];
}

export interface ProjectFileEntry {
  name: string;
  path: string;
  relativePath: string;
  modifiedMs: number | null;
  sizeBytes: number;
}

export interface ProjectTree {
  rootPath: string;
  rootName: string;
  tree: TreeNode[];
  files: ProjectFileEntry[];
  allFiles: ProjectFileEntry[];
}

export interface DashboardCard {
  path: string;
  relativePath: string;
  name: string;
  title: string;
  excerpt: string;
  wordCount: number;
  modifiedMs: number | null;
  sizeBytes: number;
}

export type IssueSeverity = "error" | "warning";

export interface WorkspaceIssue {
  file: string;
  line: number | null;
  severity: IssueSeverity;
  kind: string;
  message: string;
}

export interface WorkspaceValidationReport {
  root: string;
  filesChecked: number;
  errorCount: number;
  warningCount: number;
  issues: WorkspaceIssue[];
}

export interface DocumentTemplateInfo {
  resourceType: string;
  label: string;
  defaultDescriptionPrefix: string;
  defaultBody: string;
}

export interface TemplateCatalog {
  templates: DocumentTemplateInfo[];
  existingIds: string[];
}

export interface ScaffoldedDocument {
  id: string;
  slug: string;
  suggestedRelativePath: string;
  content: string;
}

export interface ProjectSession {
  openTabs: string[];
  activeTab: string | null;
}

export interface LintRuleConfig {
  h1InBody: boolean;
  skippedHeadingLevels: boolean;
  missingDescription: boolean;
  orphanSolution: boolean;
}

export interface ProjectStyleConfig {
  previewStylesheet: string;
  printStylesheet: string;
}

export interface LoadedStylesheets {
  previewCss: string | null;
  printCss: string | null;
  resolvedPreviewPath: string | null;
  resolvedPrintPath: string | null;
  errors: string[];
}
export interface ProjectMathConfig {
  macros: string;
  preamble: string;
}

export interface ThemeColorOverrides {
  heading1?: string;
  heading2?: string;
  heading3?: string;
  heading4?: string;
  heading5?: string;
  heading6?: string;
  codeBlockBg?: string;
  calloutNote?: string;
  calloutWarning?: string;
}

export interface RecentFileEntry {
  path: string;
  lastOpenedMs: number;
}

export interface AppSettings {
  recentProjects: string[];
  recentProjectTimestamps?: Record<string, number>;
  recentFiles?: RecentFileEntry[];
  projectSessions: Record<string, ProjectSession>;
  projectMathConfigs: Record<string, { macros: string; preamble: string }>;
  projectStyleConfigs: Record<string, ProjectStyleConfig>;
  lastProject: string | null;
  looseTabs: string[];
  looseActiveTab: string | null;
  viewMode: ViewMode;
  splitOrientation: SplitOrientation;
  layoutPreset: LayoutPreset;
  theme: ThemeId;
  fontFamily: FontFamilyChoice;
  editorFontSize: number;
  previewFontSize: number;
  lineHeight: number;
  contentWidth: number;
  themeOverrides: Record<string, ThemeColorOverrides>;
  autosave: boolean;
  loadRemoteImages: boolean;
  sidebarVisible: boolean;
  sidebarWidth: number;
  tocVisible: boolean;
  tocWidth: number;
  mathEngine: MathEngineMode;
  builtinMathEngine: BuiltinMathEngine;
  rawHtmlPolicy: RawHtmlPolicy;
  lintRules?: LintRuleConfig;
  ribbonCollapsed?: boolean;
  showStartScreen?: boolean;
  globalPreviewStylesheet: string;
  globalPrintStylesheet: string;
  globalMacros: string;
  globalPreamble: string;
}

export interface TexBinaryInfo {
  name: string;
  path: string;
  version: string | null;
}

export interface TexDetectionResult {
  available: boolean;
  distribution: string;
  preferredEngine: string | null;
  xelatex: TexBinaryInfo | null;
  pdflatex: TexBinaryInfo | null;
  latex: TexBinaryInfo | null;
  dvisvgm: TexBinaryInfo | null;
  searchedPaths: string[];
}

export interface TexRenderItem {
  id: string;
  tex: string;
  display: boolean;
}

export interface TexRenderOutput {
  id: string;
  svg: string | null;
  error: string | null;
  cached: boolean;
}

export interface ExternalFileEvent {
  path: string;
  kind: "modified" | "created" | "removed";
}

export interface ProjectTreeChangedEvent {
  rootPath: string;
}

export type ExportFormat = "html" | "pdf" | "docx" | "stripped_md";

export interface PandocInfo {
  available: boolean;
  path: string | null;
  version: string | null;
  pdfEngine: string | null;
  pdfEnginePath: string | null;
}

export interface ExportItemOutcome {
  source: string;
  output: string | null;
  status: "succeeded" | "failed" | "skipped";
  message: string;
}

export interface ExportSummary {
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
  pandocUsed: boolean;
  items: ExportItemOutcome[];
}

export interface ExportProgressEvent {
  current: number;
  total: number;
  fileName: string;
}

export interface SplitSection {
  index: number;
  title: string;
  fileName: string;
  content: string;
}

export interface AppInfo {
  name: string;
  version: string;
  authors: string;
  license: string;
  description: string;
  releaseNotes: string;
  credits: string;
  os: string;
  arch: string;
  webviewVersion: string;
}

export interface TabDocument {
  id: string;
  path: string | null;
  name: string;
  content: string;
  savedContent: string;
  isDirty: boolean;
  isSample: boolean;
  externalChange: "modified" | "removed" | null;
  editorState: EditorState | null;
  previewScrollTop: number;
}
