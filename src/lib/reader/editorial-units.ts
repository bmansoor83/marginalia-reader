import type { Paragraph, Summary } from '../contracts';

export type EditorialUnit = {
  start: number;
  end: number;
  kind: 'fragment' | 'original' | 'ornament' | 'condense';
  text: string;
};

const word = /^[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*[,.!?:;…]?$/u;
const terminal = /[.!?…]$/u;
const ornament = (text: string) => text.trim().length > 0 && !/[\p{L}\p{N}]/u.test(text);
const wordCount = (text: string) => text.trim() ? text.trim().split(/\s+/u).length : 0;

function shortDialogue(text: string): boolean {
  const trimmed = text.trim();
  const count = wordCount(trimmed);
  if (!count || count > 25 || trimmed.length > 190) return false;
  const closing: Record<string, string> = { '"': '"', '“': '”', "'": "'", '‘': '’' };
  let expected: string | undefined;
  let start = 0;
  let spokenWords = 0;
  for (let index = 0; index < trimmed.length; index++) {
    const char = trimmed[index];
    // Apostrophes inside contractions and possessives are not spoken quotation marks.
    if ((char === "'" || char === '’') && /[\p{L}\p{N}]/u.test(trimmed[index - 1] ?? '')
      && /[\p{L}\p{N}]/u.test(trimmed[index + 1] ?? '')) continue;
    if (expected && char === expected) {
      spokenWords += wordCount(trimmed.slice(start, index));
      expected = undefined;
    } else if (char in closing) {
      if (expected) return false;
      expected = closing[char];
      start = index + 1;
    } else if (char === '”' || char === '’') return false;
  }
  return !expected && spokenWords > 0 && (trimmed[0] in closing || spokenWords > count / 2);
}

const short = (text: string) => text.trim().length > 0 && text.length <= 90 && text.trim().split(/\s+/u).length <= 12;
const adjacent = (left: Paragraph, right: Paragraph) => right.position === left.position + 1
  && left.chapterId === right.chapterId && left.sceneId === right.sceneId;

/** Conservative, source-only classification; ambiguous prose still needs condensation. */
export function buildEditorialUnits(paragraphs: Paragraph[]): EditorialUnit[] {
  const units: EditorialUnit[] = [];
  for (let index = 0; index < paragraphs.length;) {
    const first = paragraphs[index];
    let end = index;
    // Quotes and dashes deliberately exclude dialogue. A complete typographic sentence
    // requires at least three isolated words and a final sentence-ending mark.
    if (word.test(first.text.trim()) && !terminal.test(first.text.trim())) {
      while (end + 1 < paragraphs.length && adjacent(paragraphs[end], paragraphs[end + 1])
        && word.test(paragraphs[end + 1].text.trim()) && !terminal.test(paragraphs[end].text.trim())) end++;
    }
    if (end - index >= 2 && terminal.test(paragraphs[end].text.trim())) {
      units.push({ start: first.position, end: paragraphs[end].position, kind: 'fragment', text: paragraphs.slice(index, end + 1).map(p => p.text.trim()).join(' ') });
      index = end + 1;
    } else {
      units.push({ start: first.position, end: first.position, kind: ornament(first.text) ? 'ornament' : (short(first.text) || shortDialogue(first.text)) ? 'original' : 'condense', text: first.text });
      index++;
    }
  }
  return units;
}

/** Group only when the prepared extract exactly covers the complete source group. */
export function preparedEditorialGroup(summaries: Summary[], unit: EditorialUnit, cutoff: number, revision?: number): Summary | undefined {
  if (unit.kind !== 'fragment' || unit.end > cutoff) return undefined;
  return summaries.find(summary => summary.level === 'paragraph' && summary.origin === 'extract'
    && summary.start === unit.start && summary.end === unit.end && summary.text === unit.text
    && summary.availableThrough <= unit.end && (revision === undefined || summary.revision === revision)
    && summary.evidence.length > 0 && summary.evidence.every(evidence => evidence.position >= unit.start && evidence.position <= unit.end)
    && Array.from({ length: unit.end - unit.start + 1 }, (_, offset) => unit.start + offset)
      .every(position => summary.evidence.some(evidence => evidence.position === position)));
}

export type EditorialParagraphRow = {
  paragraph: Paragraph;
  end: number;
  text: string;
  summary?: Summary;
};

/** Shared page projection for the canvas and margin. Groups are atomic across page and read boundaries. */
export function buildEditorialParagraphRows(
  paragraphs: Paragraph[], summaries: Summary[], cutoff: number, revision?: number,
  sourceUnits: EditorialUnit[] = buildEditorialUnits(paragraphs),
): EditorialParagraphRow[] {
  const visible = new Set(paragraphs.map(paragraph => paragraph.position));
  const groups = new Map<number, { unit: EditorialUnit; summary: Summary }>();
  for (const unit of sourceUnits) {
    if (unit.kind !== 'fragment' || !visible.has(unit.start) || !visible.has(unit.end)) continue;
    const summary = preparedEditorialGroup(summaries, unit, cutoff, revision);
    if (!summary) continue;
    const positions = Array.from({ length: unit.end - unit.start + 1 }, (_, index) => unit.start + index);
    if (positions.every(position => visible.has(position))) {
      for (const position of positions) groups.set(position, { unit, summary });
    }
  }
  const singles = new Map<number, Summary>();
  for (const summary of summaries) {
    if (summary.level === 'paragraph' && summary.start === summary.end && summary.end <= cutoff
      && summary.availableThrough <= cutoff && (revision === undefined || summary.revision === revision)) {
      singles.set(summary.start, summary);
    }
  }
  return paragraphs.flatMap(paragraph => {
    const group = groups.get(paragraph.position);
    if (group && group.unit.start !== paragraph.position) return [];
    return [{ paragraph, end: group?.unit.end ?? paragraph.position, text: group?.unit.text ?? paragraph.text,
      summary: group?.summary ?? singles.get(paragraph.position) }];
  });
}
