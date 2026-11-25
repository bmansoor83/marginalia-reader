import type { BookDetail, Evidence, ReadingHelpRequest } from '../contracts';

/** For reader-facing projections. Preparation jobs can project unpublished reading positions. */
export function readThrough(book: BookDetail, requested: number) {
  return Math.max(0, Math.min(book.paragraphCount, book.progress.cutoff, requested));
}

/** Release and supporting source must both be within the window. Shared by cards,
 * graph replay and narrative claims, including when the graph is scrubbed locally. */
export function knownThrough(item: {availableThrough:number; sourceThrough?:number; evidence:Evidence[]}, through:number) {
  const source=item.sourceThrough??item.availableThrough;
  return Number.isSafeInteger(item.availableThrough) && item.availableThrough<=through &&
    Number.isSafeInteger(source) && source>=1 && source<=item.availableThrough &&
    item.evidence.length>0 && item.evidence.every(e=>Number.isSafeInteger(e.position) &&
      e.position>=1 && e.position<=source && e.quote.trim().length>0);
}

export function passageWindow(book:BookDetail, r:Pick<ReadingHelpRequest,'action'|'cutoff'|'position'>) {
  const end=readThrough(book,Math.min(r.position,r.cutoff));
  const point=book.paragraphs[end-1];
  const scene=point && book.scenes.find(s=>s.id===point.sceneId);
  const sameScene=point && point.sceneId===book.paragraphs[r.position-1]?.sceneId;
  const through=r.action==='lead'?Math.min(end,r.position-1):end;
  const start=Math.max(1,end-3,r.action==='recap'?scene?.start??end:1);
  return {end,point,scene,sameScene,through,start,nearby:book.paragraphs.slice(start-1,through)};
}
