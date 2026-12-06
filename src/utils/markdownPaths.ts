/**
 * Path helpers shared by the preview, the insert dialogs, and the editor.
 *
 * These functions are deliberately free of Tauri and DOM imports so they can be
 * unit-tested with Node's built-in test runner.
 */

export type ImageSourceKind =
  | "data"
  | "remote"
  | "file-url"
  | "abs-win"
  | "abs-posix"
  | "relative";

/** `decodeURIComponent` throws on stray `%` characters; images such as `100%.png` must not break the preview. */
export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function classifyImageSource(src: string): ImageSourceKind {
  const value = src.trim();
  if (/^(?:data|blob):/i.test(value)) {
    return "data";
  }
  if (/^https?:\/\//i.test(value) || value.startsWith("//")) {
    return "remote";
  }
  if (/^file:\/\//i.test(value)) {
    return "file-url";
  }
  if (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\")) {
    return "abs-win";
  }
  if (value.startsWith("/")) {
    return "abs-posix";
  }
  return "relative";
}

export function stripQueryAndHash(value: string): string {
  return value.split(/[?#]/)[0] ?? "";
}

/** Converts a `file://` URL to a native filesystem path (including Windows drive and UNC forms). */
export function fileUrlToPath(url: string): string {
  const local = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(url);
  if (local) {
    let rest = local[1];
    if (/^\/[A-Za-z]:[\\/]/.test(rest)) {
      rest = rest.slice(1);
    }
    return safeDecodeURIComponent(rest);
  }

  const unc = /^file:\/\/([^/]+)(\/.*)$/i.exec(url);
  if (unc) {
    const tail = safeDecodeURIComponent(unc[2]).replace(/\//g, "\\");
    return `\\\\${unc[1]}${tail}`;
  }

  return safeDecodeURIComponent(url.replace(/^file:\/\//i, ""));
}

/** Joins a relative Markdown path onto a base directory, collapsing `.` and `..` segments. */
export function resolveRelativePath(baseDir: string, relUrl: string): string {
  const cleanRel = safeDecodeURIComponent(stripQueryAndHash(relUrl));
  const isWindows = baseDir.includes("\\") || /^[A-Za-z]:/.test(baseDir);
  const sep = isWindows ? "\\" : "/";

  const baseParts = baseDir.replace(/[\\/]+$/, "").split(/[\\/]/);
  const relParts = cleanRel.split(/[\\/]/);

  const stack: string[] = [];
  for (const part of baseParts) {
    if (part !== "") {
      stack.push(part);
    }
  }

  const rootPrefix = !isWindows && baseDir.startsWith("/") ? "/" : "";

  for (const seg of relParts) {
    if (!seg || seg === ".") {
      continue;
    }
    if (seg === "..") {
      if (stack.length > (isWindows ? 1 : 0)) {
        stack.pop();
      }
    } else {
      stack.push(seg);
    }
  }

  return `${rootPrefix}${stack.join(sep)}`;
}

/**
 * Classifies an image source and returns the local path it points at, or `null`
 * when the source should be left alone (`data:`/`remote`) or cannot be resolved.
 */
export function toLocalImagePath(
  src: string,
  kind: ImageSourceKind,
  baseDir: string | null,
): string | null {
  const clean = stripQueryAndHash(src.trim());
  switch (kind) {
    case "file-url":
      return fileUrlToPath(clean);
    case "abs-win":
    case "abs-posix":
      return safeDecodeURIComponent(clean);
    case "relative": {
      if (!baseDir) {
        return null;
      }
      return resolveRelativePath(baseDir, clean);
    }
    default:
      return null;
  }
}

/** Returns a POSIX-style relative path from one directory to a file path. */
export function relativePathFrom(fromDir: string, targetPath: string): string {
  const isWindows = fromDir.includes("\\") || /^[A-Za-z]:/.test(fromDir);
  const split = (value: string): string[] =>
    value.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);

  const fromParts = split(fromDir);
  const targetParts = split(targetPath);
  const sameRoot =
    isWindows &&
    fromParts.length > 0 &&
    targetParts.length > 0 &&
    fromParts[0].toLowerCase() === targetParts[0].toLowerCase();

  let common = 0;
  if (!isWindows || sameRoot) {
    while (
      common < fromParts.length &&
      common < targetParts.length &&
      (isWindows
        ? fromParts[common].toLowerCase() === targetParts[common].toLowerCase()
        : fromParts[common] === targetParts[common])
    ) {
      common += 1;
    }
  }

  const up = new Array(Math.max(0, fromParts.length - common)).fill("..");
  const down = targetParts.slice(common);
  const joined = [...up, ...down].join("/");
  return joined === "" ? "." : joined;
}

/** Human-friendly file name used by image fallbacks and tooltips. */
export function fileNameOf(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}
