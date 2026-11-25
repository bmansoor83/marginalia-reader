type Rect = { left: number; right: number; top: number; bottom: number };

/** Ignore later columns even when their text starts above the visible paragraph. */
export function visibleParagraphs(candidates: Array<{ position: number; rects: Rect[] }>, viewport: Rect): number[] {
  const visible = candidates.filter(candidate => candidate.rects.some(rect =>
    rect.right > rect.left && rect.bottom > rect.top &&
    rect.right > viewport.left + 1 && rect.left < viewport.right - 1 &&
    rect.bottom > viewport.top + 1 && rect.top < viewport.bottom - 1));
  return [...new Set(visible.map(candidate => candidate.position))].sort((a,b)=>a-b);
}

export function firstVisibleParagraph(candidates: Array<{ position: number; rects: Rect[] }>, viewport: Rect): number | null {
  return visibleParagraphs(candidates,viewport)[0] ?? null;
}
