import { appendFileSync, readFileSync } from "node:fs";

const changelogPath = "CHANGELOG.md";
const tag = (process.env.GITHUB_REF_NAME ?? "").replace(/^v/, "").trim();

let notes = "";
try {
  const changelog = readFileSync(changelogPath, "utf8");
  const lines = changelog.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) =>
    new RegExp(`^##\\s+\\[?v?${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]?`).test(line),
  );
  const start = headingIndex >= 0 ? headingIndex + 1 : 0;
  const collected = [];
  for (let index = start; index < lines.length; index += 1) {
    if (index > start && /^##\s+/.test(lines[index])) {
      break;
    }
    collected.push(lines[index]);
  }
  notes = collected.join("\n").trim();
} catch (error) {
  notes = "";
}

if (!notes) {
  notes = "See CHANGELOG.md for full release notes.";
}

const envPath = process.env.GITHUB_ENV;
if (envPath) {
  appendFileSync(envPath, `RELEASE_NOTES<<MDLAB_EOF\n${notes}\nMDLAB_EOF\n`);
} else {
  process.stdout.write(notes);
}
