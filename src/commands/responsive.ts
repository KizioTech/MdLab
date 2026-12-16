export interface GroupLayoutMetric {
  group: string;
  expandedWidth: number;
  compactWidth: number;
  collapsible: boolean;
}

/**
 * Given the available ribbon body width and each group's measured expanded and
 * collapsed widths, chooses which groups (from right to left) must collapse
 * into labelled dropdown buttons so the panel fits without overflowing.
 */
export function selectCollapsedGroups(
  availableWidth: number,
  groups: ReadonlyArray<GroupLayoutMetric>,
  gapWidth = 4,
): Set<string> {
  const collapsed = new Set<string>();
  if (availableWidth <= 0 || groups.length === 0) {
    return collapsed;
  }

  let total = groups.reduce((acc, g, index) => acc + g.expandedWidth + (index > 0 ? gapWidth : 0), 0);
  if (total <= availableWidth) {
    return collapsed;
  }

  for (let i = groups.length - 1; i >= 0 && total > availableWidth; i -= 1) {
    const entry = groups[i];
    if (!entry.collapsible) {
      continue;
    }
    const savings = entry.expandedWidth - entry.compactWidth;
    if (savings <= 0) {
      continue;
    }
    collapsed.add(entry.group);
    total -= savings;
  }

  return collapsed;
}
