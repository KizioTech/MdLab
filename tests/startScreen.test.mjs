import test from "node:test";
import assert from "node:assert/strict";

import {
  buildStartScreenRecentFiles,
  buildStartScreenRecentProjects,
  formatRelativeTime,
  removeRecentFile,
  upsertRecentFile,
} from "../src/utils/startScreen.ts";

test("formatRelativeTime handles recent minutes, hours, days, and unknown", () => {
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeTime(null, now), "Previously opened");
  assert.equal(formatRelativeTime(now - 20_000, now), "Just now");
  assert.equal(formatRelativeTime(now - 5 * 60_000, now), "5m ago");
  assert.equal(formatRelativeTime(now - 3 * 3_600_000, now), "3h ago");
  assert.equal(formatRelativeTime(now - 4 * 86_400_000, now), "4d ago");
});

test("buildStartScreenRecentProjects extracts names, timestamps, and honors limit", () => {
  const now = 1_700_000_000_000;
  const items = buildStartScreenRecentProjects(
    ["C:\\Docs\\Calculus", "/home/user/notes"],
    { "C:\\Docs\\Calculus": now - 120_000 },
    now,
    1,
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].name, "Calculus");
  assert.equal(items[0].formattedTime, "2m ago");
});

test("upsertRecentFile deduplicates case-insensitively across slashes and removeRecentFile removes", () => {
  const now = 1_700_000_000_000;
  let files = upsertRecentFile([], "C:\\Docs\\intro.md", now - 5000);
  files = upsertRecentFile(files, "C:/docs/INTRO.md", now);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, "C:/docs/INTRO.md");
  assert.equal(files[0].lastOpenedMs, now);

  const built = buildStartScreenRecentFiles(files, now);
  assert.equal(built.length, 1);
  assert.equal(built[0].name, "INTRO.md");
  assert.equal(built[0].formattedTime, "Just now");

  assert.deepEqual(removeRecentFile(files, "C:\\Docs\\intro.md"), []);
});
