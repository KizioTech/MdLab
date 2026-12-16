export interface RecentFileEntry {
  path: string;
  lastOpenedMs: number;
}

export interface StartScreenRecentItem {
  kind: "project" | "file";
  path: string;
  name: string;
  directory: string;
  lastOpenedMs: number | null;
  formattedTime: string;
}

export function extractBaseName(targetPath: string): string {
  const parts = targetPath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? targetPath;
}

export function extractParentDirectory(targetPath: string): string {
  const clean = targetPath.replace(/[\\/]+$/, "");
  const sepIdx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  if (sepIdx <= 0) {
    return clean;
  }
  return clean.slice(0, sepIdx);
}

export function formatRelativeTime(lastOpenedMs: number | null | undefined, nowMs = Date.now()): string {
  if (!lastOpenedMs || !Number.isFinite(lastOpenedMs) || lastOpenedMs <= 0) {
    return "Previously opened";
  }
  const diffMs = Math.max(0, nowMs - lastOpenedMs);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) {
    return "Just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 14) {
    return `${days}d ago`;
  }
  return new Date(lastOpenedMs).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function buildStartScreenRecentProjects(
  recentProjects: string[],
  timestamps: Record<string, number> | undefined,
  nowMs = Date.now(),
  limit = 6,
): StartScreenRecentItem[] {
  return recentProjects.slice(0, limit).map((projPath) => {
    const lastOpenedMs = timestamps?.[projPath] ?? null;
    return {
      kind: "project",
      path: projPath,
      name: extractBaseName(projPath),
      directory: projPath,
      lastOpenedMs,
      formattedTime: formatRelativeTime(lastOpenedMs, nowMs),
    };
  });
}

export function buildStartScreenRecentFiles(
  recentFiles: RecentFileEntry[] | undefined,
  nowMs = Date.now(),
  limit = 6,
): StartScreenRecentItem[] {
  if (!recentFiles || recentFiles.length === 0) {
    return [];
  }
  return recentFiles.slice(0, limit).map((entry) => ({
    kind: "file",
    path: entry.path,
    name: extractBaseName(entry.path),
    directory: entry.path,
    lastOpenedMs: entry.lastOpenedMs,
    formattedTime: formatRelativeTime(entry.lastOpenedMs, nowMs),
  }));
}

export function normalizeTargetKey(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

export function upsertRecentFile(
  existing: RecentFileEntry[],
  filePath: string,
  nowMs = Date.now(),
  limit = 15,
): RecentFileEntry[] {
  const key = normalizeTargetKey(filePath);
  const filtered = existing.filter((entry) => normalizeTargetKey(entry.path) !== key);
  return [{ path: filePath, lastOpenedMs: nowMs }, ...filtered].slice(0, limit);
}

export function removeRecentFile(existing: RecentFileEntry[], filePath: string): RecentFileEntry[] {
  const key = normalizeTargetKey(filePath);
  return existing.filter((entry) => normalizeTargetKey(entry.path) !== key);
}
