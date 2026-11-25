import { randomUUID } from 'node:crypto';
import type { BookDetail, Paragraph, Summary, SummaryLevel } from '../contracts';
import { createProvider, type AnalysisProvider } from './provider';
import { getAnalysis, getBook, saveAnalysis } from './storage';

export const SUMMARY_WORK_LIMIT = 8;
const MAX_FAN_IN = 8;
const MAX_SUMMARY_CHARS = 4_000;
const MAX_SOURCE_CHARS = 20_000;

export interface SummaryProgress { completed: number; limit: number; nextPosition: number; resumable: true }
export class SummaryBudgetError extends Error {
  constructor(readonly progress: SummaryProgress) { super('More summaries are ready. Choose Prepare remaining summaries to continue.'); }
}
export class SummaryUnsupportedError extends Error { constructor() { super('A supported summary could not be established from the eligible child summaries.'); } }
export class SummaryStaleError extends Error { constructor() { super('The book analysis revision changed while preparing this summary.'); } }
export class SummaryRangeError extends Error { constructor(message: string) { super(message); } }

type SummaryRequest = { bookId: string; level: SummaryLevel; start: number; end: number; cutoff: number; signal?: AbortSignal };
type SummaryOptions = { provider?: AnalysisProvider; workLimit?: number };

function rangeKey(summary: Summary): string { return `${summary.level}:${summary.start}:${summary.end}:${summary.revision}`; }
function evidenceIsExact(summary: Summary, book: BookDetail) {
  return summary.evidence.length > 0 && summary.evidence.every(evidence => evidence.position >= summary.start && evidence.position <= summary.end && evidence.position <= summary.availableThrough && evidence.quote.length > 0 && book.paragraphs[evidence.position - 1]?.text.includes(evidence.quote));
}
function eligible(summary: Summary, level: SummaryLevel, start: number, end: number, cutoff: number, revision: number, book: BookDetail) {
  return summary.level === level && summary.start === start && summary.end === end && summary.revision === revision && summary.availableThrough <= summary.end && summary.availableThrough <= cutoff && summary.end <= cutoff && evidenceIsExact(summary, book);
}
function byExactRange(summaries: Summary[], level: SummaryLevel, start: number, end: number, cutoff: number, revision: number, book: BookDetail) {
  return summaries.find(summary => eligible(summary, level, start, end, cutoff, revision, book)) ?? null;
}
function sourceEvidence(children: Summary[]) {
  const result = new Map<string, Summary['evidence'][number]>();
  for (const child of children) for (const evidence of child.evidence) result.set(`${evidence.position}\u0000${evidence.quote}`, evidence);
  return [...result.values()].sort((a, b) => a.position - b.position);
}
function contiguous(children: Summary[], start: number, end: number) {
  let next = start;
  for (const child of children) {
    if (child.start !== next || child.end < child.start) return false;
    next = child.end + 1;
  }
  return next === end + 1;
}
function pseudoParagraph(child: Summary, book: BookDetail): Paragraph {
  const source = book.paragraphs[child.end - 1];
  return { id: child.id, position: child.end, chapterId: source?.chapterId ?? '', sceneId: source?.sceneId ?? '', href: source?.href ?? '', text: child.text, html: '' };
}

/** Build a position-bounded summary tree, checkpointing every completed node. */
export async function prepareSummary(request: SummaryRequest, options: SummaryOptions = {}): Promise<{ summary: Summary; progress: SummaryProgress }> {
  const book = getBook(request.bookId);
  if (!book) throw new SummaryRangeError('Book not found.');
  if (!Number.isInteger(request.start) || !Number.isInteger(request.end) || !Number.isInteger(request.cutoff) || request.start < 1 || request.end < request.start || request.end > request.cutoff || request.cutoff > book.paragraphCount) throw new SummaryRangeError('Summary positions must be an inclusive range within the requested reading cutoff.');
  const initial = getAnalysis(book.id);
  if (initial.analysisThrough < request.end) throw new SummaryRangeError('Analysis coverage does not yet reach this summary range.');
  const revision = initial.revision;
  const provider = options.provider ?? createProvider();
  const workLimit = Math.max(1, Math.min(32, Math.floor(options.workLimit ?? SUMMARY_WORK_LIMIT)));
  let generated = 0;
  let highestCheckpoint = request.start - 1;
  let saved = initial.summaries;

  const checkCurrent = () => {
    if (request.signal?.aborted) throw new DOMException('Summary request cancelled', 'AbortError');
    const currentBook = getBook(book.id);
    const current = getAnalysis(book.id);
    if (!currentBook || currentBook.revision !== book.revision || current.revision !== revision) throw new SummaryStaleError();
    return current;
  };
  checkCurrent();
  const lookup = (level: SummaryLevel, start: number, end: number) => byExactRange(saved, level, start, end, request.cutoff, revision, book);
  const checkpoint = (summary: Summary) => {
    const current = checkCurrent();
    const replacement = [...current.summaries.filter(item => rangeKey(item) !== rangeKey(summary)), summary];
    saveAnalysis(book.id, { ...current, summaries: replacement, analysisThrough: current.analysisThrough, revision });
    saved = replacement;
    generated++;
    highestCheckpoint = Math.max(highestCheckpoint, summary.end);
  };
  const progress = (): SummaryProgress => ({ completed: generated, limit: workLimit, nextPosition: Math.min(request.end, highestCheckpoint + 1), resumable: true });
  const reserve = () => { if (generated >= workLimit) throw new SummaryBudgetError(progress()); };

  const summarizeChildren = async (level: SummaryLevel, start: number, end: number, children: Summary[]): Promise<Summary> => {
    const cached = lookup(level, start, end);
    if (cached) return cached;
    if (!contiguous(children, start, end)) throw new SummaryRangeError('Eligible child summaries do not cover this range contiguously.');
    for (const child of children) {
      if (child.availableThrough > child.end || child.end > end || child.evidence.some(evidence => evidence.position > child.end || evidence.position > child.availableThrough)) throw new SummaryRangeError('A child summary depends on material beyond its own range.');
    }
    if (children.length > MAX_FAN_IN) {
      const reduced: Summary[] = [];
      for (let i = 0; i < children.length; i += MAX_FAN_IN) {
        const group = children.slice(i, i + MAX_FAN_IN);
        reduced.push(await summarizeChildren(level, group[0].start, group.at(-1)!.end, group));
      }
      return summarizeChildren(level, start, end, reduced);
    }
    const inputs = children.map(child => pseudoParagraph(child, book));
    if (inputs.reduce((sum, paragraph) => sum + paragraph.text.length, 0) > MAX_SOURCE_CHARS) {
      if (children.length <= 1) throw new SummaryRangeError('A child summary exceeds the bounded source size.');
      const midpoint = Math.ceil(children.length / 2);
      const left = await summarizeChildren(level, start, children[midpoint - 1].end, children.slice(0, midpoint));
      const right = await summarizeChildren(level, children[midpoint].start, end, children.slice(midpoint));
      return summarizeChildren(level, start, end, [left, right]);
    }
    reserve();
    const sampleText = children.every(child => child.origin === 'sample');
    const sampleExtract = book.isSample && children.every(child => child.origin === 'sample' || child.origin === 'extract');
    const text = sampleExtract ? children.map(child => child.text).join(' ') : await provider.summarize(level, inputs, [], request.signal);
    if (!text.trim() || text.length > MAX_SUMMARY_CHARS) throw new SummaryUnsupportedError();
    if (!sampleExtract && !await provider.reviewSummary(text, inputs, request.signal)) throw new SummaryUnsupportedError();
    checkCurrent();
    const summary: Summary = { id: randomUUID(), level, start, end, text: text.trim(), evidence: sourceEvidence(children), availableThrough: Math.max(...children.map(child => child.availableThrough)), revision, origin: book.isSample && sampleText ? 'sample' : sampleExtract ? 'extract' : 'model' };
    if (summary.availableThrough > end || summary.evidence.some(evidence => evidence.position < start || evidence.position > end || !book.paragraphs[evidence.position - 1]?.text.includes(evidence.quote))) throw new SummaryRangeError('Summary evidence failed its source-range check.');
    checkpoint(summary);
    return summary;
  };

  const paragraphLeaf = async (position: number): Promise<Summary> => {
    const cached = lookup('paragraph', position, position);
    if (cached) { highestCheckpoint = Math.max(highestCheckpoint, position); return cached; }
    const paragraph = book.paragraphs[position - 1];
    if (!paragraph || paragraph.position !== position) throw new SummaryRangeError(`Missing source paragraph ${position}.`);
    if (paragraph.text.length > 12_000) throw new SummaryRangeError(`Paragraph ${position} exceeds the 12,000 character summary input limit.`);
    const current = checkCurrent();
    const eligibleClaims = current.claims.filter(claim => claim.revision === revision && claim.availableThrough <= position && claim.evidence.length > 0 && claim.evidence.every(evidence => evidence.position <= position));
    const eligibleClaimIds = new Set(eligibleClaims.map(claim => claim.id));
    const claims = eligibleClaims.filter(claim => claim.evidence.some(evidence => evidence.position === position) && (claim.derivedFrom ?? []).every(id => eligibleClaimIds.has(id)));
    reserve();
    const text = book.isSample && paragraph.text ? paragraph.text : await provider.summarize('paragraph', [paragraph], claims, request.signal);
    if (!text.trim() || text.length > MAX_SUMMARY_CHARS) throw new SummaryUnsupportedError();
    if (!book.isSample && !await provider.reviewSummary(text, [paragraph], request.signal)) throw new SummaryUnsupportedError();
    checkCurrent();
    const summary: Summary = { id: randomUUID(), level: 'paragraph', start: position, end: position, text: text.trim(), evidence: [{ position, quote: paragraph.text }], availableThrough: position, revision, origin: book.isSample ? 'extract' : 'model' };
    checkpoint(summary);
    return summary;
  };

  const aggregate = async (level: SummaryLevel, start: number, end: number): Promise<Summary> => {
    checkCurrent();
    const cached = lookup(level, start, end);
    if (cached) { highestCheckpoint = Math.max(highestCheckpoint, end); return cached; }
    if (level === 'paragraph' || level === 'scene') {
      const leaves: Summary[] = [];
      for (let position = start; position <= end; position++) leaves.push(await paragraphLeaf(position));
      return summarizeChildren(level, start, end, leaves);
    }
    const children: Summary[] = [];
    if (level === 'chapter') {
      for (const scene of book.scenes.filter(item => item.end >= start && item.start <= end)) {
        const childStart = Math.max(start, scene.start), childEnd = Math.min(end, scene.end);
        children.push(await aggregate('scene', childStart, childEnd));
      }
    } else {
      for (const chapter of book.chapters.filter(item => item.end >= start && item.start <= end)) {
        const childStart = Math.max(start, chapter.start), childEnd = Math.min(end, chapter.end);
        children.push(await aggregate('chapter', childStart, childEnd));
      }
    }
    return summarizeChildren(level, start, end, children);
  };

  if (request.level === 'scene' && !book.scenes.some(scene => scene.start <= request.start && scene.end >= request.end)) throw new SummaryRangeError('A scene summary must stay within one scene.');
  if (request.level === 'chapter' && !book.chapters.some(chapter => chapter.start <= request.start && chapter.end >= request.end)) throw new SummaryRangeError('A chapter summary must stay within one chapter.');
  const summary = await aggregate(request.level, request.start, request.end);
  return { summary, progress: progress() };
}
