import type { Paragraph, PassageOffsets } from '../contracts';

export type ReaderSelection = { position:number; offsets:PassageOffsets; cfi:string; x:number; y:number };

// Match the importer's whitespace normalization, including inline markup and publisher IDs.
export function selectedPassage(doc:Document, paragraphFor:(id:string)=>Paragraph|undefined, toCfi:(r:Range)=>string):ReaderSelection|null {
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const block = (range.startContainer.nodeType === 1 ? range.startContainer as Element : range.startContainer.parentElement)?.closest('p,li,blockquote,div');
  if (!block) return null;
  // Native paragraph selection can end at offset zero of the following block.
  // Ignore its trailing separator, but never accept text from a second paragraph.
  if (!block.contains(range.endContainer)) {
    const tail = range.cloneRange();
    tail.setStartAfter(block);
    if (tail.toString().trim()) return null;
    range.setEnd(block, block.childNodes.length);
  }
  const marker = block.querySelector(':scope > span[aria-hidden="true"][id]');
  const p = paragraphFor(marker?.id ?? block.id);
  const normalize = (s:string) => s.replace(/\s+/g,' ').trim();
  if (!p || normalize(block.textContent ?? '') !== p.text) return null;
  const selected = normalize(range.toString());
  if (!selected || selected.length > 2400) return null;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(block);
  prefix.setEnd(range.startContainer, range.startOffset);
  const preceding = prefix.toString() + (range.toString().match(/^\s*/)?.[0] ?? '');
  const start = preceding.replace(/\s+/g,' ').trimStart().length;
  if (p.text.slice(start,start+selected.length) !== selected) return null;
  const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
  if (!frame) return null;
  const rect = range.getBoundingClientRect();
  const viewport = doc.defaultView?.frameElement?.closest('.epub-viewport')?.getBoundingClientRect();
  if (!viewport || frame.left+rect.right<=viewport.left || frame.left+rect.left>=viewport.right ||
    frame.top+rect.bottom<=viewport.top || frame.top+rect.top>=viewport.bottom) return null;
  const anchor = range.cloneRange();
  anchor.collapse(true);
  return {position:p.position,offsets:{start,end:start+selected.length},cfi:toCfi(anchor),x:frame.left+rect.left,y:frame.top+rect.bottom};
}
