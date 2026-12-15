export interface MeasuredBlock {
  index: number;
  top: number;
  height: number;
  avoidBreak: boolean;
}

export interface PageBreakDecision {
  /** Index of the block immediately before which a page break should be placed. */
  beforeBlockIndex: number;
  /** Page number starting at this break (2, 3, ...). */
  pageNumber: number;
}

/**
 * Computes visual page-break positions across measured flow blocks so that
 * indivisible blocks (such as display equations, callouts, and quizzes) are
 * moved cleanly to the next page instead of being split across a page boundary.
 */
export function computePageBreaks(
  blocks: MeasuredBlock[],
  pageHeightPx: number,
): PageBreakDecision[] {
  if (blocks.length === 0 || pageHeightPx <= 0) {
    return [];
  }

  const breaks: PageBreakDecision[] = [];
  let pageStart = blocks[0].top;
  let pageNumber = 1;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const bottom = block.top + block.height;
    const used = bottom - pageStart;

    if (used <= pageHeightPx) {
      continue;
    }

    // If this block is the first thing on the current page and exceeds one page on its own,
    // keep it on the current page and start the next page after it.
    const isAtPageTop = block.top <= pageStart + 1;
    if (isAtPageTop) {
      if (i + 1 < blocks.length) {
        pageNumber += 1;
        breaks.push({ beforeBlockIndex: i + 1, pageNumber });
        pageStart = blocks[i + 1].top;
      }
      continue;
    }

    if (block.avoidBreak || block.height <= pageHeightPx) {
      pageNumber += 1;
      breaks.push({ beforeBlockIndex: i, pageNumber });
      pageStart = block.top;
    }
  }

  return breaks;
}
