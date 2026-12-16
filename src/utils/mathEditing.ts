export type MathDelimiter = "dollar" | "double-dollar" | "paren" | "bracket";

export interface MathSpan {
  /** Offset of the opening delimiter in the document. */
  from: number;
  /** Offset just past the closing delimiter in the document. */
  to: number;
  /** Offset of the first character of the TeX source (inside the delimiters). */
  innerFrom: number;
  /** Offset just past the last character of the TeX source (inside the delimiters). */
  innerTo: number;
  display: boolean;
  delimiter: MathDelimiter;
}

export interface MathSelectionContext {
  /** TeX source inside the enclosing math delimiters. */
  tex: string;
  display: boolean;
  /** Document range covering the delimiters so it can be replaced as a whole. */
  from: number;
  to: number;
  /** Selection offsets relative to `tex` (used to place the caret inside the dialog). */
  selectionFrom: number;
  selectionTo: number;
}

function isWhitespace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

/**
 * Finds math spans (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`) outside fenced and inline
 * code so the math dialog can edit an existing equation around the caret instead of
 * treating the selection as a brand-new equation.
 */
export function findMathSpans(source: string): MathSpan[] {
  const spans: MathSpan[] = [];
  const len = source.length;
  let i = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inlineCodeTicks = 0;

  while (i < len) {
    const atLineStart = i === 0 || source[i - 1] === "\n";

    if (inlineCodeTicks === 0 && atLineStart) {
      let ws = i;
      let spaces = 0;
      while (ws < len && source[ws] === " " && spaces < 3) {
        ws += 1;
        spaces += 1;
      }
      if (ws < len && (source[ws] === "`" || source[ws] === "~")) {
        const ch = source[ws];
        let count = 0;
        while (ws + count < len && source[ws + count] === ch) {
          count += 1;
        }
        if (count >= 3) {
          if (!inFence) {
            inFence = true;
            fenceChar = ch;
            fenceLen = count;
          } else if (ch === fenceChar && count >= fenceLen) {
            let k = ws + count;
            while (k < len && (source[k] === " " || source[k] === "\t" || source[k] === "\r")) {
              k += 1;
            }
            if (k === len || source[k] === "\n") {
              inFence = false;
            }
          }
          i = findLineEnd(source, i);
          continue;
        }
      }
    }

    if (inFence) {
      i = findLineEnd(source, i);
      continue;
    }

    if (source[i] === "`") {
      let ticks = 0;
      while (i + ticks < len && source[i + ticks] === "`") {
        ticks += 1;
      }
      if (inlineCodeTicks === 0) {
        inlineCodeTicks = ticks;
      } else if (inlineCodeTicks === ticks) {
        inlineCodeTicks = 0;
      }
      i += ticks;
      continue;
    }

    if (inlineCodeTicks > 0) {
      i += 1;
      continue;
    }

    if (source[i] === "\\" && i + 1 < len) {
      const next = source[i + 1];
      if (next === "$" || next === "\\") {
        i += 2;
        continue;
      }
      if (next === "[") {
        const close = source.indexOf("\\]", i + 2);
        if (close !== -1) {
          const inner = source.slice(i + 2, close);
          if (inner.trim().length > 0) {
            spans.push({
              from: i,
              to: close + 2,
              innerFrom: i + 2,
              innerTo: close,
              display: true,
              delimiter: "bracket",
            });
            i = close + 2;
            continue;
          }
        }
      }
      if (next === "(") {
        const close = source.indexOf("\\)", i + 2);
        if (close !== -1 && !source.slice(i + 2, close).includes("\n")) {
          const inner = source.slice(i + 2, close);
          if (inner.trim().length > 0) {
            spans.push({
              from: i,
              to: close + 2,
              innerFrom: i + 2,
              innerTo: close,
              display: false,
              delimiter: "paren",
            });
            i = close + 2;
            continue;
          }
        }
      }
    }

    if (source[i] === "$" && source[i + 1] === "$") {
      let j = i + 2;
      let close = -1;
      while (j + 1 < len) {
        if (source[j] === "\\") {
          j += 2;
          continue;
        }
        if (source[j] === "$" && source[j + 1] === "$") {
          close = j;
          break;
        }
        j += 1;
      }
      if (close !== -1) {
        const inner = source.slice(i + 2, close);
        if (inner.trim().length > 0) {
          spans.push({
            from: i,
            to: close + 2,
            innerFrom: i + 2,
            innerTo: close,
            display: true,
            delimiter: "double-dollar",
          });
          i = close + 2;
          continue;
        }
      }
      i += 1;
      continue;
    }

    if (source[i] === "$") {
      const start = i + 1;
      if (start < len) {
        const first = source[start];
        if (!isWhitespace(first) && first !== "$") {
          let j = start;
          let close = -1;
          while (j < len) {
            const ch = source[j];
            if (ch === "\n") {
              break;
            }
            if (ch === "\\" && j + 1 < len) {
              j += 2;
              continue;
            }
            if (ch === "$") {
              const prev = source[j - 1];
              const next = source[j + 1];
              if (
                !isWhitespace(prev) &&
                !(next !== undefined && next >= "0" && next <= "9") &&
                next !== "$"
              ) {
                const inner = source.slice(start, j);
                if (inner.trim().length > 0) {
                  close = j;
                }
              }
              break;
            }
            j += 1;
          }
          if (close !== -1) {
            spans.push({
              from: i,
              to: close + 1,
              innerFrom: start,
              innerTo: close,
              display: false,
              delimiter: "dollar",
            });
            i = close + 1;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  return spans;
}

function findLineEnd(source: string, start: number): number {
  const idx = source.indexOf("\n", start);
  return idx === -1 ? source.length : idx + 1;
}

/**
 * Returns the math expression enclosing the selection or caret, if any. The returned
 * selection offsets are relative to the extracted TeX source. When the whole expression
 * is selected, the caret is placed at the end so template buttons insert instead of
 * replacing the existing equation.
 */
export function getMathSelectionContext(
  source: string,
  selFrom: number,
  selTo: number,
): MathSelectionContext | null {
  const from = Math.max(0, Math.min(source.length, Math.min(selFrom, selTo)));
  const to = Math.max(from, Math.min(source.length, Math.max(selFrom, selTo)));

  for (const span of findMathSpans(source)) {
    if (from < span.from || to > span.to) {
      continue;
    }
    if (from === to && (from === span.from || from === span.to)) {
      continue;
    }
    const tex = source.slice(span.innerFrom, span.innerTo);
    const coversWhole = from <= span.innerFrom && to >= span.innerTo;
    if (coversWhole) {
      return {
        tex,
        display: span.display,
        from: span.from,
        to: span.to,
        selectionFrom: tex.length,
        selectionTo: tex.length,
      };
    }
    const relFrom = Math.max(0, Math.min(tex.length, from - span.innerFrom));
    const relTo = Math.max(relFrom, Math.min(tex.length, to - span.innerFrom));
    return {
      tex,
      display: span.display,
      from: span.from,
      to: span.to,
      selectionFrom: relFrom,
      selectionTo: relTo,
    };
  }
  return null;
}

export interface TexTemplate {
  label: string;
  tex: string;
  /** Placeholder ranges inside `tex` that can be selected or filled with selected text. */
  slots: Array<{ from: number; to: number }>;
}

/**
 * Compiles a template pattern where `§...§` marks an editable placeholder
 * (for example `\\frac{§a§}{§b§}`).
 */
export function compileTexTemplate(label: string, pattern: string): TexTemplate {
  let tex = "";
  let index = 0;
  const slots: Array<{ from: number; to: number }> = [];
  while (index < pattern.length) {
    const marker = pattern[index];
    if (marker === "§") {
      const end = pattern.indexOf("§", index + 1);
      if (end !== -1) {
        const content = pattern.slice(index + 1, end);
        const from = tex.length;
        tex += content;
        slots.push({ from, to: tex.length });
        index = end + 1;
        continue;
      }
    }
    tex += marker;
    index += 1;
  }
  return { label, tex, slots };
}

export interface TexTemplateEdit {
  value: string;
  selectionFrom: number;
  selectionTo: number;
}

/**
 * Inserts a template at the current caret (or replaces the selected range) so templates
 * can be nested inside existing expressions such as a matrix cell. When text is selected
 * and the template has placeholders, the selection fills the first placeholder.
 */
export function applyTexTemplate(
  value: string,
  from: number,
  to: number,
  template: TexTemplate,
): TexTemplateEdit {
  const start = Math.max(0, Math.min(value.length, Math.min(from, to)));
  const end = Math.max(start, Math.min(value.length, Math.max(from, to)));
  const selected = value.slice(start, end);

  let insert = template.tex;
  let slots = template.slots.map((slot) => ({ ...slot }));

  if (selected.length > 0 && slots.length > 0) {
    const first = slots[0];
    const delta = selected.length - (first.to - first.from);
    insert = insert.slice(0, first.from) + selected + insert.slice(first.to);
    slots = [
      { from: first.from, to: first.from + selected.length },
      ...slots.slice(1).map((slot) => ({
        from: slot.from + delta,
        to: slot.to + delta,
      })),
    ];
  }

  const nextValue = value.slice(0, start) + insert + value.slice(end);
  let selectionFrom: number;
  let selectionTo: number;

  if (selected.length > 0 && slots.length > 0) {
    if (slots.length > 1) {
      selectionFrom = start + slots[1].from;
      selectionTo = start + slots[1].to;
    } else {
      selectionFrom = start + slots[0].to;
      selectionTo = selectionFrom;
    }
  } else if (slots.length > 0) {
    selectionFrom = start + slots[0].from;
    selectionTo = start + slots[0].to;
  } else {
    selectionFrom = start + insert.length;
    selectionTo = selectionFrom;
  }

  return { value: nextValue, selectionFrom, selectionTo };
}
