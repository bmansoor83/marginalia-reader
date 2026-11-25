import type { BookDetail, Summary, SummaryLevel } from '../contracts';
import { buildEditorialUnits, preparedEditorialGroup } from './editorial-units';

export type SummaryUnit = {
  key: string;
  level: SummaryLevel;
  label: string;
  start: number;
  end: number;
  partial: boolean;
};
export type OverviewLevel = Exclude<SummaryLevel, 'paragraph'>;
export const childLevel = { book: 'chapter', chapter: 'scene', scene: 'paragraph' } as const;

/** The visible tree is clipped before either labels or derived text reach the UI. */
export function overviewUnit(book: BookDetail, level: OverviewLevel, position: number, cutoff: number): SummaryUnit | null {
  const range = level === 'book' ? { id: book.id, start: 1, end: book.paragraphCount }
    : level === 'chapter' ? book.chapters.find(unit => unit.start <= position && unit.end >= position)
    : book.scenes.find(unit => unit.start <= position && unit.end >= position);
  if (!range || range.start > cutoff) return null;
  const label = level === 'book' ? book.title : level === 'chapter'
    ? book.chapters.find(unit => unit.id === range.id)!.title
    : `Scene ${book.scenes.filter(unit => unit.chapterId === book.scenes.find(scene => scene.id === range.id)?.chapterId).findIndex(unit => unit.id === range.id) + 1}`;
  return { key: range.id, level, label, start: range.start, end: Math.min(range.end, cutoff), partial: range.end > cutoff };
}

export function childUnits(book: BookDetail, parent: SummaryUnit, summaries: Summary[] = []): SummaryUnit[] {
  if (parent.level === 'paragraph') return [];
  const level = childLevel[parent.level];
  if (level === 'paragraph' && summaries.length) {
    const groups = buildEditorialUnits(book.paragraphs).filter(unit => unit.start >= parent.start && unit.end <= parent.end
      && preparedEditorialGroup(summaries, unit, parent.end, book.revision));
    return book.paragraphs.filter(p => p.position >= parent.start && p.position <= parent.end).flatMap(p => {
      const group = groups.find(unit => p.position >= unit.start && p.position <= unit.end);
      if (group && p.position !== group.start) return [];
      return [{ key: p.id, level, label: group ? `Paragraphs ${group.start}–${group.end}` : `Paragraph ${p.position}`,
        start: p.position, end: group?.end ?? p.position, partial: false }];
    });
  }
  const ranges = level === 'chapter' ? book.chapters.map(unit => ({ ...unit, label: unit.title }))
    : level === 'scene' ? book.scenes.filter(unit => unit.start >= parent.start && unit.start <= parent.end).map((unit, index) => ({ ...unit, label: `Scene ${index + 1}` }))
    : book.paragraphs.map(unit => ({ id: unit.id, start: unit.position, end: unit.position, label: `Paragraph ${unit.position}` }));
  return ranges.filter(unit => unit.start >= parent.start && unit.start <= parent.end).map(unit => ({
    key: unit.id, level, label: unit.label, start: unit.start, end: Math.min(unit.end, parent.end), partial: unit.end > parent.end,
  }));
}

export function summaryForUnit(summaries: Summary[], unit: SummaryUnit, revision: number): Summary | undefined {
  return summaries.find(summary => summary.level === unit.level && summary.start === unit.start && summary.end === unit.end
    && summary.revision === revision && summary.availableThrough <= unit.end
    && summary.evidence.length > 0 && summary.evidence.every(evidence => evidence.position >= unit.start && evidence.position <= unit.end));
}

export function adjacentUnitPosition(book: BookDetail, level: OverviewLevel, position: number, direction: -1 | 1): number | null {
  if (level === 'book') return null;
  const units = level === 'scene' ? book.scenes : book.chapters;
  const index = units.findIndex(unit => unit.start <= position && unit.end >= position);
  return index < 0 ? null : units[index + direction]?.start ?? null;
}
