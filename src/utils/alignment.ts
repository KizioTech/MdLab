export type BlockAlignment = "left" | "center" | "right" | "justify";

export interface AlignmentEdit {
  from: number;
  to: number;
  insert: string;
  selectFromOffset: number;
  selectToOffset: number;
}

const OPEN_WRAPPER_RE = /^<(div|figure|p)\b[^>]*\balign=["']?(left|center|right|justify)["']?[^>]*>\s*$/i;
const CLOSE_WRAPPER_RE = /^<\/(div|figure|p)>\s*$/i;
const IMAGE_LINE_RE = /^!\[[^\]]*\]\([^)]+\)/;

function findLineBounds(text: string, from: number, to: number): { start: number; end: number } {
  const safeFrom = Math.max(0, Math.min(text.length, from));
  const safeTo = Math.max(safeFrom, Math.min(text.length, to));
  let start = safeFrom;
  while (start > 0 && text[start - 1] !== "\n") {
    start -= 1;
  }
  let end = safeTo;
  if (end > safeFrom && text[end - 1] === "\n") {
    end -= 1;
  }
  while (end < text.length && text[end] !== "\n") {
    end += 1;
  }
  return { start, end };
}

function findEnclosingAlignmentBlock(
  text: string,
  cursorLineStart: number,
  cursorLineEnd: number,
): { start: number; end: number; tag: string; align: string } | null {
  const lines = text.split("\n");
  const lineStarts: number[] = [];
  let pos = 0;
  let targetLineIdx = 0;
  for (let i = 0; i < lines.length; i += 1) {
    lineStarts.push(pos);
    const lineEnd = pos + lines[i].length;
    if (cursorLineStart >= pos && cursorLineStart <= lineEnd) {
      targetLineIdx = i;
    }
    pos = lineEnd + 1;
  }

  // Also locate end line index.
  let endLineIdx = targetLineIdx;
  pos = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const lineEnd = pos + lines[i].length;
    if (cursorLineEnd >= pos && cursorLineEnd <= lineEnd) {
      endLineIdx = i;
    }
    pos = lineEnd + 1;
  }

  for (let openIdx = targetLineIdx; openIdx >= 0; openIdx -= 1) {
    const openMatch = OPEN_WRAPPER_RE.exec(lines[openIdx].trim());
    if (!openMatch) {
      if (CLOSE_WRAPPER_RE.test(lines[openIdx].trim()) && openIdx < targetLineIdx) {
        return null;
      }
      continue;
    }
    const tag = openMatch[1].toLowerCase();
    const align = openMatch[2].toLowerCase();
    for (let closeIdx = Math.max(openIdx + 1, endLineIdx); closeIdx < lines.length; closeIdx += 1) {
      const closeMatch = CLOSE_WRAPPER_RE.exec(lines[closeIdx].trim());
      if (closeMatch && closeMatch[1].toLowerCase() === tag) {
        const start = lineStarts[openIdx];
        const end = lineStarts[closeIdx] + lines[closeIdx].length;
        return { start, end, tag, align };
      }
    }
    return null;
  }
  return null;
}

function unwrapInnerBody(blockText: string): string {
  const lines = blockText.split("\n");
  if (lines.length >= 2 && OPEN_WRAPPER_RE.test(lines[0].trim()) && CLOSE_WRAPPER_RE.test(lines[lines.length - 1].trim())) {
    const inner = lines.slice(1, -1);
    while (inner.length > 0 && inner[0].trim() === "") {
      inner.shift();
    }
    while (inner.length > 0 && inner[inner.length - 1].trim() === "") {
      inner.pop();
    }
    return inner.join("\n");
  }
  return blockText;
}

/**
 * Wraps, updates, or unwraps a Markdown block (paragraph, heading, image, caption, callout)
 * with clean CommonMark-compatible alignment markup.
 */
export function applyBlockAlignment(
  documentText: string,
  selFrom: number,
  selTo: number,
  align: BlockAlignment | "none",
): AlignmentEdit {
  const bounds = findLineBounds(documentText, selFrom, selTo);
  const enclosing = findEnclosingAlignmentBlock(documentText, bounds.start, bounds.end);

  if (enclosing) {
    const existingText = documentText.slice(enclosing.start, enclosing.end);
    if (align === "none") {
      const unwrapped = unwrapInnerBody(existingText);
      return {
        from: enclosing.start,
        to: enclosing.end,
        insert: unwrapped,
        selectFromOffset: 0,
        selectToOffset: unwrapped.length,
      };
    }
    const updated = existingText.replace(
      /^(<(?:div|figure|p)\b[^>]*\balign=["']?)(left|center|right|justify)(["']?[^>]*>)/i,
      `$1${align}$3`,
    );
    return {
      from: enclosing.start,
      to: enclosing.end,
      insert: updated,
      selectFromOffset: 0,
      selectToOffset: updated.length,
    };
  }

  const rawSlice = documentText.slice(bounds.start, bounds.end);
  const trimmed = rawSlice.trim();

  if (align === "none") {
    const unwrapped = unwrapInnerBody(trimmed);
    return {
      from: bounds.start,
      to: bounds.end,
      insert: unwrapped,
      selectFromOffset: 0,
      selectToOffset: unwrapped.length,
    };
  }

  if (trimmed.length === 0) {
    const open = `<div align="${align}">\n\n`;
    const placeholder = "Aligned content";
    const close = "\n\n</div>";
    return {
      from: bounds.start,
      to: bounds.end,
      insert: `${open}${placeholder}${close}`,
      selectFromOffset: open.length,
      selectToOffset: open.length + placeholder.length,
    };
  }

  const open = `<div align="${align}">\n\n`;
  const close = "\n\n</div>";
  return {
    from: bounds.start,
    to: bounds.end,
    insert: `${open}${trimmed}${close}`,
    selectFromOffset: open.length,
    selectToOffset: open.length + trimmed.length,
  };
}

/**
 * Wraps a selected image (and optional second-line caption) or inserts a figure + caption template.
 */
export function wrapImageWithCaptionFigure(
  documentText: string,
  selFrom: number,
  selTo: number,
  align: BlockAlignment = "center",
): AlignmentEdit {
  const bounds = findLineBounds(documentText, selFrom, selTo);
  const rawSlice = documentText.slice(bounds.start, bounds.end).trim();

  if (rawSlice.length === 0) {
    const open = `<figure align="${align}">\n\n![Alt text](image.png)\n\n<figcaption>`;
    const placeholder = "Figure caption";
    const close = "</figcaption>\n\n</figure>";
    return {
      from: bounds.start,
      to: bounds.end,
      insert: `${open}${placeholder}${close}`,
      selectFromOffset: open.length,
      selectToOffset: open.length + placeholder.length,
    };
  }

  if (/^<figure\b/i.test(rawSlice)) {
    const updated = rawSlice.replace(
      /^(<figure\b[^>]*\balign=["']?)(left|center|right|justify)(["']?[^>]*>)/i,
      `$1${align}$3`,
    );
    return {
      from: bounds.start,
      to: bounds.end,
      insert: updated,
      selectFromOffset: 0,
      selectToOffset: updated.length,
    };
  }

  const lines = rawSlice.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2 && IMAGE_LINE_RE.test(lines[0])) {
    const imageLine = lines[0];
    const captionBody = lines.slice(1).join(" ");
    const open = `<figure align="${align}">\n\n${imageLine}\n\n<figcaption>`;
    const close = "</figcaption>\n\n</figure>";
    return {
      from: bounds.start,
      to: bounds.end,
      insert: `${open}${captionBody}${close}`,
      selectFromOffset: open.length,
      selectToOffset: open.length + captionBody.length,
    };
  }

  const open = `<figure align="${align}">\n\n${rawSlice}\n\n<figcaption>`;
  const placeholder = "Figure caption";
  const close = "</figcaption>\n\n</figure>";
  return {
    from: bounds.start,
    to: bounds.end,
    insert: `${open}${placeholder}${close}`,
    selectFromOffset: open.length,
    selectToOffset: open.length + placeholder.length,
  };
}
