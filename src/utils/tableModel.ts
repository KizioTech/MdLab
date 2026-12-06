/**
 * Pure model + serializer for GitHub Flavored Markdown tables.
 *
 * Kept dependency-free so the table dialog, the preview editor, and the unit
 * tests all share exactly the same output.
 */

export type TableAlign = "left" | "center" | "right";

export interface TableModel {
  header: string[];
  rows: string[][];
  aligns: TableAlign[];
}

export interface ParsedTable {
  model: TableModel;
  /** First source line (0-based) of the table. */
  startLine: number;
  /** Last source line (0-based) of the table. */
  endLine: number;
}

export function createEmptyTable(rows = 3, columns = 3, header = true): TableModel {
  const safeRows = Math.max(0, Math.round(rows));
  const safeCols = Math.max(1, Math.round(columns));
  return {
    header: header
      ? Array.from({ length: safeCols }, (_, col) =>
          col === 0 ? "Column 1" : `Column ${col + 1}`,
        )
      : Array.from({ length: safeCols }, () => ""),
    rows: Array.from({ length: safeRows }, () =>
      Array.from({ length: safeCols }, () => ""),
    ),
    aligns: Array.from({ length: safeCols }, () => "left"),
  };
}

/** Escapes pipes and turns intra-cell newlines into `<br>` so the table stays valid GFM. */
export function escapeTableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function separatorFor(align: TableAlign, width: number): string {
  const w = Math.max(3, width);
  if (align === "center") {
    return `:${"-".repeat(Math.max(1, w - 2))}:`;
  }
  if (align === "right") {
    return `${"-".repeat(Math.max(2, w - 1))}:`;
  }
  return `:${"-".repeat(Math.max(2, w - 1))}`;
}

/**
 * Serializes a table with padded columns so the Markdown source is pleasant to
 * read and diffs stay small. Column widths account for the alignment markers.
 */
export function tableToMarkdown(table: TableModel): string {
  const columnCount = Math.max(
    table.header.length,
    table.aligns.length,
    ...table.rows.map((row) => row.length),
  );
  if (columnCount === 0) {
    return "";
  }

  const header = Array.from({ length: columnCount }, (_, col) => table.header[col] ?? "");
  const aligns = Array.from(
    { length: columnCount },
    (_, col) => table.aligns[col] ?? "left",
  );
  const rows = table.rows.map((row) =>
    Array.from({ length: columnCount }, (_, col) => row[col] ?? ""),
  );

  const escapedHeader = header.map(escapeTableCell);
  const escapedRows = rows.map((row) => row.map(escapeTableCell));

  const widths = Array.from({ length: columnCount }, (_, col) => {
    const separatorLength = separatorFor(aligns[col], 3).length;
    return Math.max(
      separatorLength,
      escapedHeader[col].length,
      ...escapedRows.map((row) => row[col].length),
    );
  });

  const pad = (value: string, width: number): string =>
    value + " ".repeat(Math.max(0, width - value.length));

  const renderRow = (cells: string[]): string =>
    `| ${cells.map((cell, col) => pad(cell, widths[col])).join(" | ")} |`;

  const separator = `| ${aligns
    .map((align, col) => separatorFor(align, widths[col]))
    .join(" | ")} |`;

  return [renderRow(escapedHeader), separator, ...escapedRows.map(renderRow)].join("\n");
}

/** Splits a table row on unescaped pipes, honoring `\|` and inline code spans. */
export function splitTableRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) {
    row = row.slice(1);
  }
  if (row.endsWith("|") && !row.endsWith("\\|")) {
    row = row.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  let escaped = false;
  let codeFence = 0;

  for (let i = 0; i < row.length; i += 1) {
    const char = row[i];
    if (escaped) {
      // Keep the escape for non-pipe characters (e.g. `\*`), drop it for pipes.
      current += char === "|" ? "|" : `\\${char}`;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === "`") {
      codeFence = codeFence === 0 ? 1 : 0;
      current += char;
      continue;
    }
    if (char === "|" && codeFence === 0) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function isSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) {
    return false;
  }
  return /^\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)+\|?$/.test(trimmed);
}

function alignOf(separatorCell: string): TableAlign {
  const cell = separatorCell.trim();
  if (cell.startsWith(":") && cell.endsWith(":")) {
    return "center";
  }
  if (cell.endsWith(":")) {
    return "right";
  }
  return "left";
}

export function isTableLine(line: string): boolean {
  return line.includes("|");
}

/** Parses a table starting at `startLine`; returns `null` when the lines are not a GFM table. */
export function parseTable(lines: string[], startLine: number): ParsedTable | null {
  if (startLine < 0 || startLine + 1 >= lines.length) {
    return null;
  }
  const headerLine = lines[startLine];
  const separatorLine = lines[startLine + 1];
  if (!isTableLine(headerLine) || !isSeparatorRow(separatorLine)) {
    return null;
  }

  const header = splitTableRow(headerLine);
  const aligns = splitTableRow(separatorLine).map(alignOf);
  const rows: string[][] = [];

  let endLine = startLine + 1;
  for (let index = startLine + 2; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || !isTableLine(line)) {
      break;
    }
    rows.push(splitTableRow(line));
    endLine = index;
  }

  const columnCount = Math.max(header.length, aligns.length);
  return {
    model: {
      header: Array.from({ length: columnCount }, (_, col) => header[col] ?? ""),
      rows: rows.map((row) =>
        Array.from({ length: columnCount }, (_, col) => row[col] ?? ""),
      ),
      aligns: Array.from({ length: columnCount }, (_, col) => aligns[col] ?? "left"),
    },
    startLine,
    endLine,
  };
}

/** Finds the table the cursor line belongs to, scanning outwards from that line. */
export function findTableAtLine(lines: string[], lineIndex: number): ParsedTable | null {
  if (lines.length === 0) {
    return null;
  }
  const cursor = Math.max(0, Math.min(lines.length - 1, lineIndex));

  let from = cursor;
  while (from > 0 && isTableLine(lines[from - 1])) {
    from -= 1;
  }

  let to = cursor;
  while (to + 1 < lines.length && isTableLine(lines[to + 1])) {
    to += 1;
  }

  for (let start = from; start <= to; start += 1) {
    const parsed = parseTable(lines, start);
    if (parsed && parsed.endLine <= to) {
      return parsed;
    }
  }
  return null;
}

export function cloneTable(table: TableModel): TableModel {
  return {
    header: [...table.header],
    rows: table.rows.map((row) => [...row]),
    aligns: [...table.aligns],
  };
}

/**
 * Parses tab-separated (Excel/Sheets) or comma-separated clipboard text into a
 * rectangular grid. Quoted CSV cells may contain commas and escaped quotes.
 */
export function parseDelimitedTable(text: string): string[][] {
  const trimmed = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (!trimmed.trim()) {
    return [];
  }

  const delimiter = trimmed.includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (quoted) {
      if (char === '"' && trimmed[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.length === 0) {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += char;
  }
  row.push(cell);
  rows.push(row);

  const width = Math.max(...rows.map((entry) => entry.length));
  return rows.map((entry) =>
    Array.from({ length: width }, (_, col) => entry[col] ?? ""),
  );
}
