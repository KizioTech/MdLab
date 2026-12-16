import { EditorState, Compartment, EditorSelection } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import {
  defaultHighlightStyle,
  syntaxHighlighting,
  HighlightStyle,
} from "@codemirror/language";
import {
  searchKeymap,
  highlightSelectionMatches,
  openSearchPanel,
} from "@codemirror/search";
import { tags } from "@lezer/highlight";
import {
  applyBlockAlignment,
  wrapImageWithCaptionFigure,
  type BlockAlignment,
} from "../utils/alignment";
import {
  getMathSelectionContext,
  type MathSelectionContext,
} from "../utils/mathEditing";

const markdownLabHighlightStyle = HighlightStyle.define([
  { tag: tags.heading1, fontWeight: "700", fontSize: "1.35em", color: "var(--heading-1)" },
  { tag: tags.heading2, fontWeight: "700", fontSize: "1.2em", color: "var(--heading-2)" },
  { tag: tags.heading3, fontWeight: "600", fontSize: "1.1em", color: "var(--heading-3)" },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: "600", color: "var(--heading-4)" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: "var(--accent)", textDecoration: "underline" },
  { tag: tags.url, color: "var(--accent)" },
  { tag: tags.monospace, fontFamily: "var(--font-mono)", color: "var(--code-inline-fg)" },
  { tag: tags.quote, color: "var(--text-muted)", fontStyle: "italic" },
  { tag: tags.meta, color: "var(--text-muted)" },
  { tag: tags.comment, color: "var(--text-muted)" },
  { tag: tags.keyword, color: "var(--syn-keyword)" },
  { tag: tags.string, color: "var(--syn-string)" },
  { tag: tags.number, color: "var(--syn-number)" },
]);

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--editor-bg)",
    color: "var(--editor-fg)",
    fontSize: "var(--editor-font-size)",
    fontFamily: "var(--font-mono)",
  },
  ".cm-scroller": {
    overflow: "auto",
    lineHeight: "1.65",
    padding: "16px 0",
    fontFamily: "var(--font-mono)",
  },
  ".cm-content": {
    padding: "0 24px 80px 12px",
    caretColor: "var(--accent)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--editor-gutter-bg)",
    color: "var(--editor-gutter-fg)",
    borderRight: "1px solid var(--border-subtle)",
    userSelect: "none",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--editor-active-line)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--editor-active-line)",
    color: "var(--text-primary)",
  },
  ".cm-selectionBackground, ::selection": {
    backgroundColor: "var(--editor-selection) !important",
  },
  ".cm-cursor": {
    borderLeftColor: "var(--accent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--surface-elevated)",
    color: "var(--text-primary)",
    borderBottom: "1px solid var(--border-subtle)",
  },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": {
    fontSize: "12px",
  },
});

export interface CodeEditorOptions {
  parent: HTMLElement;
  initialContent: string;
  onChange: (value: string) => void;
  /** Saves a pasted/dropped image and returns the Markdown path to insert. */
  onPasteImage?: (file: File) => Promise<string | null>;
}

/**
 * Wraps CodeMirror 6 with per-tab state preservation, Markdown formatting helpers, and search.
 */
export class CodeEditor {
  private readonly view: EditorView;
  private readonly wrapCompartment = new Compartment();
  private readonly onChange: (value: string) => void;
  private readonly onPasteImage?: (file: File) => Promise<string | null>;
  private suppressChange = false;

  constructor(options: CodeEditorOptions) {
    this.onChange = options.onChange;
    this.onPasteImage = options.onPasteImage;
    this.view = new EditorView({
      state: this.createState(options.initialContent),
      parent: options.parent,
    });
  }

  createState(content: string): EditorState {
    return EditorState.create({
      doc: content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        highlightSelectionMatches(),
        this.wrapCompartment.of(EditorView.lineWrapping),
        markdown({ codeLanguages: languages }),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        syntaxHighlighting(markdownLabHighlightStyle),
        editorTheme,
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        EditorView.domEventHandlers({
          paste: (event) => this.handleImagePaste(event),
          drop: (event, view) => this.handleImageDrop(event, view),
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !this.suppressChange) {
            this.onChange(update.state.doc.toString());
          }
        }),
      ],
    });
  }

  getState(): EditorState {
    return this.view.state;
  }

  setState(state: EditorState): void {
    this.suppressChange = true;
    try {
      this.view.setState(state);
    } finally {
      this.suppressChange = false;
    }
  }

  getValue(): string {
    return this.view.state.doc.toString();
  }

  setValue(content: string): void {
    this.suppressChange = true;
    try {
      this.view.dispatch({
        changes: {
          from: 0,
          to: this.view.state.doc.length,
          insert: content,
        },
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
    } finally {
      this.suppressChange = false;
    }
  }

  openFind(): void {
    openSearchPanel(this.view);
    this.view.focus();
  }

  undo(): void {
    undo(this.view);
    this.view.focus();
  }

  redo(): void {
    redo(this.view);
    this.view.focus();
  }

  toggleHeading(level: 1 | 2 | 3): void {
    const prefix = `${"#".repeat(level)} `;
    const { state } = this.view;
    const line = state.doc.lineAt(state.selection.main.head);
    const stripped = line.text.replace(/^#{1,6}\s+/, "");
    const nextText = line.text.startsWith(prefix) ? stripped : `${prefix}${stripped}`;

    this.view.dispatch({
      changes: { from: line.from, to: line.to, insert: nextText },
      selection: EditorSelection.cursor(line.from + nextText.length),
    });
    this.view.focus();
  }

  wrapSelection(prefix: string, suffix: string, placeholder: string): void {
    const { state } = this.view;
    const range = state.selection.main;
    const selected = state.doc.sliceString(range.from, range.to);
    const body = selected.length > 0 ? selected : placeholder;
    const inserted = `${prefix}${body}${suffix}`;

    this.view.dispatch({
      changes: { from: range.from, to: range.to, insert: inserted },
      selection: EditorSelection.range(
        range.from + prefix.length,
        range.from + prefix.length + body.length,
      ),
    });
    this.view.focus();
  }

  toggleLinePrefix(prefix: string): void {
    const { state } = this.view;
    const fromLine = state.doc.lineAt(state.selection.main.from).number;
    const toLine = state.doc.lineAt(state.selection.main.to).number;
    const changes: Array<{ from: number; to: number; insert: string }> = [];

    for (let ln = fromLine; ln <= toLine; ln++) {
      const line = state.doc.line(ln);
      if (line.text.startsWith(prefix)) {
        changes.push({ from: line.from, to: line.from + prefix.length, insert: "" });
      } else {
        changes.push({ from: line.from, to: line.from, insert: prefix });
      }
    }

    this.view.dispatch({ changes });
    this.view.focus();
  }

  applyAlignment(align: BlockAlignment | "none"): void {
    const { state } = this.view;
    const sel = state.selection.main;
    const edit = applyBlockAlignment(state.doc.toString(), sel.from, sel.to, align);
    this.view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.insert },
      selection: EditorSelection.range(
        edit.from + edit.selectFromOffset,
        edit.from + edit.selectToOffset,
      ),
      scrollIntoView: true,
    });
    this.view.focus();
  }

  insertAlignedFigure(align: BlockAlignment = "center"): void {
    const { state } = this.view;
    const sel = state.selection.main;
    const edit = wrapImageWithCaptionFigure(state.doc.toString(), sel.from, sel.to, align);
    this.view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.insert },
      selection: EditorSelection.range(
        edit.from + edit.selectFromOffset,
        edit.from + edit.selectToOffset,
      ),
      scrollIntoView: true,
    });
    this.view.focus();
  }

  insertBlock(snippet: string): void {
    this.insertBlockAfterLine(snippet);
  }

  /** Inserts a block after the end of the current line (or selected lines) instead of splitting text at the caret. */
  insertBlockAfterLine(
    snippet: string,
    selectFromOffset?: number,
    selectToOffset?: number,
  ): void {
    const { state } = this.view;
    const selection = state.selection.main;
    const line = state.doc.lineAt(selection.to);
    const prefix = line.text.trim().length === 0 ? "" : "\n\n";
    const text = `${prefix}${snippet}\n`;
    const insertAt = line.to;
    const bodyStart = insertAt + prefix.length;

    const nextSelection =
      selectFromOffset !== undefined && selectToOffset !== undefined
        ? EditorSelection.range(bodyStart + selectFromOffset, bodyStart + selectToOffset)
        : EditorSelection.cursor(bodyStart + snippet.length);

    this.view.dispatch({
      changes: { from: insertAt, to: insertAt, insert: text },
      selection: nextSelection,
      scrollIntoView: true,
    });
    this.view.focus();
  }

  /** Replaces the current selection with inline text, optionally selecting a sub-range of the inserted text. */
  insertInline(text: string, selectFromOffset?: number, selectToOffset?: number): void {
    const range = this.view.state.selection.main;
    const selection =
      selectFromOffset !== undefined && selectToOffset !== undefined
        ? EditorSelection.range(range.from + selectFromOffset, range.from + selectToOffset)
        : EditorSelection.cursor(range.from + text.length);

    this.view.dispatch({
      changes: { from: range.from, to: range.to, insert: text },
      selection,
      scrollIntoView: true,
    });
    this.view.focus();
  }

  getSelectionText(): string {
    const range = this.view.state.selection.main;
    return this.view.state.doc.sliceString(range.from, range.to);
  }

  /** Finds the math expression around the caret/selection so it can be edited in place. */
  getMathContext(): MathSelectionContext | null {
    const state = this.view.state;
    const range = state.selection.main;
    return getMathSelectionContext(state.doc.toString(), range.from, range.to);
  }

  getSelectionRange(): { from: number; to: number } {
    const range = this.view.state.selection.main;
    return { from: range.from, to: range.to };
  }

  /** 1-based line number of the primary cursor. */
  getCursorLine(): number {
    const head = this.view.state.selection.main.head;
    return this.view.state.doc.lineAt(head).number;
  }

  getLineRange(lineFrom: number, lineTo: number): { from: number; to: number } {
    const doc = this.view.state.doc;
    const start = Math.max(1, Math.min(doc.lines, Math.round(lineFrom)));
    const end = Math.max(start, Math.min(doc.lines, Math.round(lineTo)));
    return { from: doc.line(start).from, to: doc.line(end).to };
  }

  replaceRange(from: number, to: number, text: string): void {
    this.view.dispatch({
      changes: { from, to, insert: text },
      selection: EditorSelection.cursor(from + text.length),
      scrollIntoView: true,
    });
    this.view.focus();
  }

  /** Replaces a 1-based inclusive line range in a single undo step. */
  replaceLines(startLine: number, endLine: number, text: string): void {
    const range = this.getLineRange(startLine, endLine);
    this.replaceRange(range.from, range.to, text);
  }

  selectRange(from: number, to: number): void {
    this.view.dispatch({
      selection: EditorSelection.range(from, to),
      scrollIntoView: true,
    });
    this.view.focus();
  }

  private handleImagePaste(event: ClipboardEvent): boolean {
    if (!this.onPasteImage) {
      return false;
    }
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (files.length === 0) {
      return false;
    }
    event.preventDefault();
    void this.insertImageFiles(files);
    return true;
  }

  private handleImageDrop(event: DragEvent, view: EditorView): boolean {
    if (!this.onPasteImage) {
      return false;
    }
    const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (files.length === 0) {
      return false;
    }
    event.preventDefault();
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (position !== null) {
      view.dispatch({ selection: EditorSelection.cursor(position) });
    }
    void this.insertImageFiles(files);
    return true;
  }

  private async insertImageFiles(files: File[]): Promise<void> {
    for (const file of files) {
      const path = await this.onPasteImage?.(file);
      if (path) {
        this.insertInline(`![](${path})`);
      }
    }
  }

  focus(): void {
    this.view.focus();
  }

  getScrollDOM(): HTMLElement {
    return this.view.scrollDOM;
  }

  getScrollTop(): number {
    return this.view.scrollDOM.scrollTop;
  }

  getTopVisibleLine(): number {
    const scrollTop = this.view.scrollDOM.scrollTop;
    const block = this.view.lineBlockAtHeight(scrollTop);
    return this.view.state.doc.lineAt(block.from).number;
  }

  scrollToLine(line: number): void {
    const doc = this.view.state.doc;
    const clamped = Math.max(1, Math.min(doc.lines, Math.round(line)));
    const lineInfo = doc.line(clamped);
    const block = this.view.lineBlockAt(lineInfo.from);
    this.view.scrollDOM.scrollTop = block.top;
  }

  destroy(): void {
    this.view.destroy();
  }
}
