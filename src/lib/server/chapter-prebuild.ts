import { randomUUID } from 'node:crypto';
import type { BookDetail, Paragraph, Summary, SummaryLevel } from '../contracts';
import { buildEditorialUnits } from '../reader/editorial-units';
import type { ChapterEditorialProvider, EditorialInput, EditorialPassage } from './chapter-editor';

// Ordinary chapters fit a direct source request. Longer inputs are reduced in
// bounded, separately reviewed source chunks; no arbitrary source truncation.
export const EDITORIAL_SOURCE_CHARS = 36_000;
export const EDITORIAL_INPUT_CHARS = 52_000;
export const EDITORIAL_TEXT_CHARS = 4_000;
const MAX_REPAIRS = 2;

export interface EditorialAudit {
  phase: 'draft' | 'review' | 'repair' | 'fallback';
  level: SummaryLevel;
  start: number;
  end: number;
  ceiling: number;
  maxInputPosition: number;
  inputChars: number;
  elapsedMs: number;
  reason?: 'expanded' | 'unsupported';
}
export interface ChapterPrebuildRequest {
  book: BookDetail;
  start: number;
  end: number;
  cutoff: number;
  provider: ChapterEditorialProvider;
  existingSummaries?: Summary[];
  signal?: AbortSignal;
  concurrency?: number;
}
export interface ChapterPrebuildResult { summaries: Summary[]; chapter: Summary; audit: EditorialAudit[] }
export interface BookPrefixPrebuildResult { summaries: Summary[]; book: Summary; audit: EditorialAudit[] }
export class EditorialUnsupportedError extends Error {
  constructor(readonly level: SummaryLevel, readonly start: number, readonly end: number) { super(`Editorial review did not establish a supported ${level} synopsis for ${start}–${end}.`); }
}

/** A flagged chapter stays private until a person decides how to use its suggestions. */
export class ChapterSuggestionsWithheldError extends EditorialUnsupportedError {
  constructor(
    start: number,
    end: number,
    readonly ceiling: number,
    readonly draft: string,
    readonly issues: string[],
    readonly audit: EditorialAudit[],
  ) {
    super('chapter', start, end);
    this.name = 'ChapterSuggestionsWithheldError';
    this.message = `Chapter synopsis for ${start}–${end} withheld for inspection; review suggestions were not applied.`;
  }
}

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Chapter prebuild cancelled', 'AbortError');
}
function validate(request: ChapterPrebuildRequest) {
  const { book, start, end, cutoff } = request;
  if (![start, end, cutoff].every(Number.isInteger) || start < 1 || end < start || end > cutoff || cutoff > book.paragraphCount) throw new Error('Editorial range must lie within the fixed eligible cutoff.');
  for (let position = 1; position <= end; position++) {
    const paragraph = book.paragraphs[position - 1];
    if (!paragraph || paragraph.position !== position || !paragraph.text.trim()) throw new Error(`Missing or empty source paragraph ${position}.`);
  }
  if (request.concurrency !== undefined && (!Number.isInteger(request.concurrency) || request.concurrency < 1 || request.concurrency > 8)) throw new Error('Editorial concurrency must be an integer between one and eight.');
  checkCancelled(request.signal);
}
function sourcePassages(paragraphs: Paragraph[]): EditorialPassage[] {
  return paragraphs.map(paragraph => ({ start: paragraph.position, end: paragraph.position, availableThrough: paragraph.position, kind: 'source', text: paragraph.text }));
}
function sourceEvidence(book: BookDetail, start: number, end: number) {
  return book.paragraphs.slice(start - 1, end).map(paragraph => ({ position: paragraph.position, quote: paragraph.text }));
}
const wordCount = (text: string) => text.trim().split(/\s+/u).filter(Boolean).length;
function validExisting(summary: Summary, request: ChapterPrebuildRequest) {
  return summary.revision === request.book.revision && Number.isInteger(summary.start) && Number.isInteger(summary.end)
    && summary.start >= 1 && summary.end >= summary.start && summary.end <= request.cutoff
    && summary.availableThrough === summary.end
    && summary.text.trim().length > 0 && summary.evidence.length > 0
    && summary.evidence.every(evidence => evidence.position >= summary.start && evidence.position <= summary.end && evidence.quote.length > 0 && request.book.paragraphs[evidence.position - 1]?.text.includes(evidence.quote))
    && request.book.paragraphs.slice(summary.start - 1, summary.end).every(paragraph => summary.evidence.some(evidence => evidence.position === paragraph.position));
}

/** Split even an unusually long paragraph without silently dropping source text. */
function boundedGroups(passages: EditorialPassage[]): EditorialPassage[][] {
  const groups: EditorialPassage[][] = [];
  let group: EditorialPassage[] = [], chars = 0;
  for (const passage of passages) {
    // Bounding serialized characters also handles heavily escaped source text.
    let offset = 0;
    while (offset < passage.text.length) {
      let length = Math.min(passage.text.length - offset, EDITORIAL_SOURCE_CHARS / 2);
      let piece = { ...passage, text: passage.text.slice(offset, offset + length) };
      while (JSON.stringify(piece).length > EDITORIAL_SOURCE_CHARS) {
        length = Math.floor(length / 2);
        piece = { ...passage, text: passage.text.slice(offset, offset + length) };
      }
      const size = JSON.stringify(piece).length;
      if (chars + size > EDITORIAL_SOURCE_CHARS && group.length) { groups.push(group); group = []; chars = 0; }
      group.push(piece); chars += size; offset += length;
    }
  }
  if (group.length) groups.push(group);
  return groups;
}

function compiler(request: ChapterPrebuildRequest) {
  const summaries = (request.existingSummaries ?? []).filter(summary => validExisting(summary, request));
  const audit: EditorialAudit[] = [];
  const cached = (level: SummaryLevel, start: number, end: number) => summaries.find(summary => summary.level === level && summary.start === start && summary.end === end);
  const append = (level: SummaryLevel, start: number, end: number, text: string, origin: Summary['origin']): Summary => {
    const summary: Summary = { id: randomUUID(), level, start, end, text, evidence: sourceEvidence(request.book, start, end), availableThrough: end, revision: request.book.revision, origin };
    summaries.push(summary);
    return summary;
  };
  const inputFor = (level: SummaryLevel, start: number, end: number, passages: EditorialPassage[]): EditorialInput => {
    const ceiling = Math.max(...passages.map(passage => passage.availableThrough));
    if (ceiling > end || end > request.cutoff || passages.some(passage => passage.start < start || passage.end > end || passage.availableThrough < passage.end)) throw new Error('Editorial input exceeds its source range or eligible ceiling.');
    return { level, start, end, ceiling, passages };
  };
  const call = async <T>(phase: EditorialAudit['phase'], input: EditorialInput, extra: object, run: () => Promise<T>): Promise<T> => {
    checkCancelled(request.signal);
    const inputChars = JSON.stringify({ ...input, ...extra }).length;
    if (inputChars > EDITORIAL_INPUT_CHARS) throw new Error('Editorial request exceeds the bounded input size.');
    const started = performance.now();
    try { return await run(); }
    finally {
      audit.push({ phase, level: input.level, start: input.start, end: input.end, ceiling: input.ceiling, maxInputPosition: Math.max(...input.passages.map(passage => passage.availableThrough)), inputChars, elapsedMs: performance.now() - started });
      checkCancelled(request.signal);
    }
  };
  const reviewed = async (input: EditorialInput): Promise<string> => {
    let text = await call('draft', input, {}, () => request.provider.draft(input, request.signal));
    for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
      text = text.trim();
      if (!text || text.length > EDITORIAL_TEXT_CHARS) throw new EditorialUnsupportedError(input.level, input.start, input.end);
      const review = await call('review', input, { text }, () => request.provider.review(input, text, request.signal));
      if (review.accepted && review.issues.length === 0) return text;
      if (attempt === MAX_REPAIRS) break;
      if (!Array.isArray(review.issues) || review.issues.length > 8 || review.issues.some(issue => typeof issue !== 'string' || issue.length > 500)) throw new Error('Editorial repair instructions exceed the bounded review size.');
      // Review findings are suggestions for a person, never authority to replace
      // a chapter recap. This also applies to intermediate chapter reductions.
      if (input.level === 'chapter') throw new ChapterSuggestionsWithheldError(input.start, input.end, input.ceiling, text, [...review.issues], [...audit]);
      text = await call('repair', input, { text, issues: review.issues }, () => request.provider.repair(input, text, review.issues, request.signal));
    }
    throw new EditorialUnsupportedError(input.level, input.start, input.end);
  };
  const compose = async (level: SummaryLevel, start: number, end: number, passages: EditorialPassage[]): Promise<string> => {
    const groups = boundedGroups(passages);
    if (groups.length === 1) return reviewed(inputFor(level, start, end, groups[0]));
    const reduced: EditorialPassage[] = [];
    // Intermediate drafts are never published as early-range artifacts: their
    // metadata carries the maximum exposure of everything used to create them.
    for (const group of groups) {
      const groupStart = Math.min(...group.map(passage => passage.start));
      const groupEnd = Math.max(...group.map(passage => passage.availableThrough));
      const text = await reviewed(inputFor(level, groupStart, groupEnd, group));
      reduced.push({ start: groupStart, end: groupEnd, availableThrough: groupEnd, kind: 'reviewed', text });
    }
    if (reduced.reduce((sum, passage) => sum + JSON.stringify(passage).length, 0) >= passages.reduce((sum, passage) => sum + JSON.stringify(passage).length, 0)) throw new Error('Editorial reduction did not reduce the bounded input.');
    return compose(level, start, end, reduced);
  };
  const aggregate = async (level: SummaryLevel, start: number, end: number): Promise<Summary> => {
    const existing = cached(level, start, end);
    if (existing) return existing;
    const passages = sourcePassages(request.book.paragraphs.slice(start - 1, end));
    let text: string;
    let fallback: EditorialAudit['reason'];
    try {
      text = await compose(level, start, end, passages);
      const original = passages.map(passage => passage.text).join(' ');
      if (level === 'paragraph' && (text.length >= original.length || wordCount(text) >= wordCount(original))) fallback = 'expanded';
    } catch (error) {
      if (level !== 'paragraph' || !(error instanceof EditorialUnsupportedError)) throw error;
      fallback = 'unsupported';
      text = '';
    }
    checkCancelled(request.signal);
    if (fallback) {
      audit.push({ phase: 'fallback', level, start, end, ceiling: end, maxInputPosition: end, inputChars: 0, elapsedMs: 0, reason: fallback });
      return append(level, start, end, passages.map(passage => passage.text).join(' '), 'extract');
    }
    return append(level, start, end, text, 'model');
  };
  return { summaries, audit, cached, append, aggregate };
}

/** Pure preparation: the caller atomically commits only a fully successful result. */
export async function prebuildChapter(request: ChapterPrebuildRequest): Promise<ChapterPrebuildResult> {
  validate(request);
  const chapter = request.book.chapters.find(item => item.start <= request.start && item.end >= request.end);
  if (!chapter) throw new Error('Chapter prebuild must remain within one exact chapter.');
  const build = compiler(request);
  const eligible = request.book.paragraphs.slice(request.start - 1, request.end);
  const units = buildEditorialUnits(eligible);
  const originals = new Set(units.filter(unit => unit.kind !== 'condense').flatMap(unit => Array.from({ length: unit.end - unit.start + 1 }, (_, offset) => unit.start + offset)));
  // Execute independent leaves in bounded batches, then append in source order.
  // Completion timing never changes persisted order or IDs of earlier artifacts.
  for (let offset = 0; offset < eligible.length; offset += request.concurrency ?? 3) {
    const batch = eligible.slice(offset, offset + (request.concurrency ?? 3));
    // aggregate appends only after a result is complete; collect in private
    // compilers so concurrency cannot reorder the public artifact list.
    const pending = await Promise.allSettled(batch.map(async paragraph => {
      const existing = build.cached('paragraph', paragraph.position, paragraph.position);
      if (existing) return existing;
      if (originals.has(paragraph.position)) return null;
      const leaf = compiler({ ...request, start: paragraph.position, end: paragraph.position, existingSummaries: [] });
      const summary = await leaf.aggregate('paragraph', paragraph.position, paragraph.position);
      build.audit.push(...leaf.audit);
      return summary;
    }));
    // Finish accounting for in-flight provider work before surfacing a failure.
    const leaves = pending.map(result => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    checkCancelled(request.signal);
    for (let index = 0; index < batch.length; index++) {
      const paragraph = batch[index];
      if (build.cached('paragraph', paragraph.position, paragraph.position)) continue;
      if (leaves[index]) build.summaries.push(leaves[index]!);
      else build.append('paragraph', paragraph.position, paragraph.position, paragraph.text, 'extract');
    }
  }
  for (const unit of units) if (unit.kind === 'fragment' && !build.cached('paragraph', unit.start, unit.end)) build.append('paragraph', unit.start, unit.end, unit.text, 'extract');
  for (const scene of request.book.scenes.filter(item => item.start <= request.end && item.end >= request.start)) {
    await build.aggregate('scene', Math.max(request.start, scene.start), Math.min(request.end, scene.end));
  }
  const result = await build.aggregate('chapter', request.start, request.end);
  checkCancelled(request.signal);
  return { summaries: build.summaries, chapter: result, audit: build.audit };
}

/** Book-so-far is drafted directly from its own eligible source, never relabeled. */
export async function prebuildBookPrefix(request: ChapterPrebuildRequest): Promise<BookPrefixPrebuildResult> {
  validate(request);
  if (request.start !== 1) throw new Error('A book-so-far synopsis must start at paragraph one.');
  const build = compiler(request);
  const book = await build.aggregate('book', 1, request.end);
  checkCancelled(request.signal);
  return { summaries: build.summaries, book, audit: build.audit };
}
