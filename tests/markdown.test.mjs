import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyImageSource,
  fileUrlToPath,
  relativePathFrom,
  resolveRelativePath,
  safeDecodeURIComponent,
  toLocalImagePath,
} from "../src/utils/markdownPaths.ts";
import {
  escapeTableCell,
  findTableAtLine,
  parseDelimitedTable,
  parseTable,
  tableToMarkdown,
} from "../src/utils/tableModel.ts";
import { computePageBreaks } from "../src/utils/printPagination.ts";
import { applyBlockAlignment, wrapImageWithCaptionFigure } from "../src/utils/alignment.ts";

test("safeDecodeURIComponent keeps stray percent signs", () => {
  assert.equal(safeDecodeURIComponent("100%.png"), "100%.png");
  assert.equal(safeDecodeURIComponent("a%20b.png"), "a b.png");
});

test("classifies image sources used by the preview", () => {
  assert.equal(classifyImageSource("data:image/png;base64,abc"), "data");
  assert.equal(classifyImageSource("https://example.com/a.png"), "remote");
  assert.equal(classifyImageSource("//cdn.example.com/a.png"), "remote");
  assert.equal(classifyImageSource("file:///C:/images/a.png"), "file-url");
  assert.equal(classifyImageSource("C:\\images\\a.png"), "abs-win");
  assert.equal(classifyImageSource("C:/images/a.png"), "abs-win");
  assert.equal(classifyImageSource("\\\\server\\share\\a.png"), "abs-win");
  assert.equal(classifyImageSource("/home/me/a.png"), "abs-posix");
  assert.equal(classifyImageSource("images/a.png"), "relative");
  assert.equal(classifyImageSource("images/100%.png"), "relative");
});

test("converts file URLs to native paths", () => {
  assert.equal(fileUrlToPath("file:///C:/Users/me/a%20b.png"), "C:/Users/me/a b.png");
  assert.equal(fileUrlToPath("file:///home/me/a.png"), "/home/me/a.png");
  assert.equal(fileUrlToPath("file://fileserver/share/a%20b.png"), "\\\\fileserver\\share\\a b.png");
});

test("resolves relative paths and produces portable relative paths", () => {
  assert.equal(
    resolveRelativePath("C:\\project\\docs", "../images/a.png"),
    "C:\\project\\images\\a.png",
  );
  assert.equal(
    resolveRelativePath("/home/me/project/docs", "./images/a.png"),
    "/home/me/project/docs/images/a.png",
  );
  assert.equal(
    relativePathFrom("C:\\project\\docs", "C:\\project\\assets\\a.png"),
    "../assets/a.png",
  );
  assert.equal(
    relativePathFrom("/home/me/project/docs", "/home/me/project/assets/a.png"),
    "../assets/a.png",
  );
});

test("local image paths account for query strings, percent encoding, and absolute paths", () => {
  assert.equal(
    toLocalImagePath("images/100%.png?raw=1", "relative", "C:\\project"),
    "C:\\project\\images\\100%.png",
  );
  assert.equal(
    toLocalImagePath("images/my%20photo.png#top", "relative", "C:\\project"),
    "C:\\project\\images\\my photo.png",
  );
  assert.equal(
    toLocalImagePath("C:\\Users\\Me\\Pictures\\a.png", "abs-win", null),
    "C:\\Users\\Me\\Pictures\\a.png",
  );
  assert.equal(
    toLocalImagePath("/home/me/Pictures/a.png", "abs-posix", "C:\\project"),
    "/home/me/Pictures/a.png",
  );
  assert.equal(toLocalImagePath("images/local.png", "relative", null), null);
  assert.equal(toLocalImagePath("https://example.com/a.png", "remote", null), null);
});

test("escapes table cells and pads serialized columns", () => {
  assert.equal(escapeTableCell("a|b"), "a\\|b");
  assert.equal(escapeTableCell("a\nb"), "a<br>b");
  const markdown = tableToMarkdown({
    header: ["Name", "Age"],
    rows: [["Ada", "36"]],
    aligns: ["left", "right"],
  });
  assert.match(markdown, /^\| Name\s+\| Age\s+\|$/m);
  assert.match(markdown, /^\| :---\s+\| --:\s+\|$/m);
  assert.match(markdown, /^\| Ada\s+\| 36\s+\|$/m);
});

test("parses a table and finds it from any line", () => {
  const lines = [
    "# Title",
    "",
    "| Name | Age |",
    "| :--- | ---: |",
    "| Ada | 36 |",
    "| Grace | 85 |",
    "",
    "After",
  ];
  const parsed = parseTable(lines, 2);
  assert.ok(parsed);
  assert.deepEqual(parsed.model.header, ["Name", "Age"]);
  assert.deepEqual(parsed.model.aligns, ["left", "right"]);
  assert.deepEqual(parsed.model.rows, [
    ["Ada", "36"],
    ["Grace", "85"],
  ]);
  assert.equal(parsed.startLine, 2);
  assert.equal(parsed.endLine, 5);

  const fromBody = findTableAtLine(lines, 4);
  assert.equal(fromBody?.startLine, 2);
  assert.equal(findTableAtLine(lines, 0), null);
});

test("round-trips escaped pipes through serialization", () => {
  const markdown = tableToMarkdown({
    header: ["Expr", "Value"],
    rows: [["a|b", "1"]],
    aligns: ["left", "left"],
  });
  const parsed = parseTable(markdown.split("\n"), 0);
  assert.ok(parsed);
  assert.equal(parsed.model.rows[0][0], "a|b");
});

test("parses tab-separated and quoted CSV clipboard data", () => {
  assert.deepEqual(parseDelimitedTable("A\tB\n1\t2\n"), [
    ["A", "B"],
    ["1", "2"],
  ]);
  assert.deepEqual(parseDelimitedTable('"Last, First",Age\n"Doe, Jane",42'), [
    ["Last, First", "Age"],
    ["Doe, Jane", "42"],
  ]);
  assert.deepEqual(parseDelimitedTable(""), []);
});

test("computePageBreaks avoids splitting display equations across pages", () => {
  const blocks = [
    { index: 0, top: 0, height: 420, avoidBreak: false },
    { index: 1, top: 430, height: 420, avoidBreak: false },
    // Starts at 860, ends at 1040 -> crosses pageHeight 960 and is an equation
    { index: 2, top: 860, height: 180, avoidBreak: true },
    { index: 3, top: 1050, height: 200, avoidBreak: false },
  ];
  const breaks = computePageBreaks(blocks, 960);
  assert.deepEqual(breaks, [{ beforeBlockIndex: 2, pageNumber: 2 }]);
});

test("applyBlockAlignment wraps, updates, and unwraps text blocks cleanly", () => {
  const src = "Centered paragraph";
  const wrapped = applyBlockAlignment(src, 0, src.length, "center");
  assert.equal(wrapped.insert, '<div align="center">\n\nCentered paragraph\n\n</div>');

  const doc = wrapped.insert;
  const cursorInside = doc.indexOf("Centered");
  const updated = applyBlockAlignment(doc, cursorInside, cursorInside, "right");
  assert.equal(updated.insert, '<div align="right">\n\nCentered paragraph\n\n</div>');

  const cleared = applyBlockAlignment(updated.insert, cursorInside, cursorInside, "none");
  assert.equal(cleared.insert, "Centered paragraph");
});

test("wrapImageWithCaptionFigure builds aligned figure + figcaption from image and caption lines", () => {
  const src = "![Slope diagram](slope.png)\nFigure 1: Slope of a tangent";
  const edit = wrapImageWithCaptionFigure(src, 0, src.length, "center");
  assert.equal(
    edit.insert,
    '<figure align="center">\n\n![Slope diagram](slope.png)\n\n<figcaption>Figure 1: Slope of a tangent</figcaption>\n\n</figure>',
  );
});
