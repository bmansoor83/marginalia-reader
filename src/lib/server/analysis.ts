import { randomUUID } from 'node:crypto';
import type { AnalysisJob, BookDetail, Claim, Summary } from '../contracts';
import { OpenAIProvider, MAX_ANALYSIS_PARAGRAPH_CHARS, ProviderUnavailableError, type AnalysisProvider, type Candidate } from './provider';
import { getBook, getAnalysis, getBookJob, listPendingJobs } from './storage';
import { acquireAnalysisJob, ANALYSIS_LEASE_MS, cancelStoredAnalysis, checkpointAnalysisSubmission, commitAnalysisCheckpoint, createOrGetAnalysisJob, finishAnalysisJob, renewAnalysisJob, visibleAnalysisJob } from './analysis-job-store';
import { sampleClaims, sampleParagraphs, sampleSummaries } from './sample';

type SampleFixture = { paragraphs: Array<{ position: number; text: string }>; claims: Claim[]; summaries: Summary[] };
type SampleFixtureLoader = () => SampleFixture | null;
let fixtureLoader: SampleFixtureLoader = () => ({ paragraphs: sampleParagraphs.map((text, index) => ({ position: index + 1, text })), claims: sampleClaims, summaries: sampleSummaries });
export function setSampleFixtureLoader(loader: SampleFixtureLoader) { fixtureLoader = loader; }

declare global {
  // Next can evaluate this module through separate route bundles; the process owns one worker registry.
  var __ebookAnalysisActive: Map<string, Promise<void>> | undefined;
  var __ebookAnalysisControllers: Map<string, AbortController> | undefined;
}
const active = globalThis.__ebookAnalysisActive ??= new Map<string, Promise<void>>();
const controllers = globalThis.__ebookAnalysisControllers ??= new Map<string, AbortController>();
// Paid jobs checkpoint every submission and deliberately disable adapter retries:
// a timed-out request can have reached the provider even without a response.
const createJobProvider = () => new OpenAIProvider(undefined, undefined, fetch, { retries: 0 });
const failText = (error: unknown) => error instanceof ProviderUnavailableError ? error.message : error instanceof Error ? error.message.slice(0, 300) : 'Analysis failed';
class OwnershipLost extends Error {}

function matchingSample(book: BookDetail): SampleFixture | null {
  if (!book.isSample) return null;
  const fixture = fixtureLoader();
  if (!fixture || fixture.paragraphs.length !== book.paragraphs.length) return null;
  const matching = fixture.paragraphs.every(expected => book.paragraphs[expected.position - 1]?.position === expected.position && book.paragraphs[expected.position - 1]?.text.trim() === expected.text.trim());
  if (!matching) return null;
  const verifiedClaims = fixture.claims.filter(claim => claim.evidence.length && claim.evidence.every(e => book.paragraphs[e.position - 1]?.position === e.position && book.paragraphs[e.position - 1]?.text.includes(e.quote)));
  const verifiedSummaries = fixture.summaries.filter(summary => summary.evidence.length && summary.evidence.every(e => book.paragraphs[e.position - 1]?.text.includes(e.quote)) && summary.end <= book.paragraphCount);
  return { ...fixture, claims: verifiedClaims, summaries: verifiedSummaries };
}

export function createAnalysisJob(bookId: string, target: number, providerFactory: () => AnalysisProvider = createJobProvider, options: {summaryMode?: 'separate'; retry?: boolean} = {}): AnalysisJob | null {
  const job = createOrGetAnalysisJob(bookId, target, options);
  if (job && ['queued', 'running'].includes(job.status)) resumeJob(job, providerFactory);
  return job;
}

export function cancelAnalysis(bookId: string): AnalysisJob | null {
  const job = cancelStoredAnalysis(bookId);
  if (job) controllers.get(job.id)?.abort();
  return job;
}

// Only explicit commands/startup recovery may start a worker. State reads never do.
export function resumePendingJobs(providerFactory: () => AnalysisProvider = createJobProvider): void {
  for (const job of listPendingJobs()) resumeJob(job, providerFactory);
}

export function resumeBookJob(bookId: string, providerFactory: () => AnalysisProvider = createJobProvider): AnalysisJob | null {
  const job = getBookJob(bookId);
  if (job && ['queued', 'running'].includes(job.status)) resumeJob(job, providerFactory);
  return visibleAnalysisJob(getBookJob(bookId));
}

export function startAnalysis(jobId: string, provider?: AnalysisProvider | (() => AnalysisProvider)): Promise<void> {
  const existing = active.get(jobId);
  if (existing) return existing;
  const controller = new AbortController();
  controllers.set(jobId, controller);
  const factory = typeof provider === 'function' ? provider : () => provider ?? createJobProvider();
  const promise = runAnalysis(jobId, factory, controller).finally(() => { active.delete(jobId); controllers.delete(jobId); });
  active.set(jobId, promise);
  return promise;
}

function resumeJob(job: AnalysisJob, factory: () => AnalysisProvider) { void startAnalysis(job.id, factory).catch(() => undefined); }

async function runAnalysis(jobId: string, factory: () => AnalysisProvider, controller: AbortController): Promise<void> {
  const owner = randomUUID();
  let job = acquireAnalysisJob(jobId, owner);
  if (!job) return;
  const signal = controller.signal;
  const heartbeat = setInterval(() => {
    try { if (!renewAnalysisJob(jobId, owner)) controller.abort(); }
    catch { controller.abort(); }
  }, ANALYSIS_LEASE_MS / 3);
  heartbeat.unref();
  const ensureOwnership = () => {
    if (signal.aborted || !renewAnalysisJob(jobId, owner)) throw new OwnershipLost();
  };
  const submit = async <T,>(position: number, phase: string, request: () => Promise<T>): Promise<T> => {
    if (signal.aborted || !checkpointAnalysisSubmission(jobId, owner, position, phase)) throw new OwnershipLost();
    const result = await request();
    ensureOwnership();
    return result;
  };
  try {
    const initialBook = getBook(job.bookId);
    const sample = initialBook && matchingSample(initialBook);
    const provider = factory();
    while (job.completedThrough < job.target) {
      ensureOwnership();
      const book = getBook(job.bookId);
      if (!book || book.revision !== job.revision) throw new OwnershipLost();
      const position = job.completedThrough + 1;
      const paragraph = book.paragraphs[position - 1];
      if (!paragraph || paragraph.position !== position) throw new Error(`Missing source paragraph ${position}`);
      if (paragraph.text.length > MAX_ANALYSIS_PARAGRAPH_CHARS) throw new Error(`Paragraph ${position} exceeds the current ${MAX_ANALYSIS_PARAGRAPH_CHARS.toLocaleString()} character analysis limit.`);
      const analysis = getAnalysis(book.id);
      const prefixClaim = (claim: Claim) => claim.revision === job!.revision && claim.availableThrough <= position - 1 && claim.evidence.every(e => e.position <= position - 1);
      let newClaims: Claim[] = [];
      let newSummaries: Summary[] = [];
      if (sample) {
        newClaims = sample.claims.filter(c => c.availableThrough === position && c.revision === job!.revision);
        newSummaries = sample.summaries.filter(s => s.end === position && s.revision === job!.revision);
      } else {
        const prior = analysis.claims.filter(prefixClaim).slice(-30);
        const contextParagraphs = book.paragraphs.filter(p => p.position < position && p.position >= Math.max(1, position - 3));
        const candidates = await submit(position, 'extract', () => provider.extract(paragraph, prior, contextParagraphs, signal));
        const mechanical = validateCandidates(candidates, paragraph);
        const decisions = mechanical.length ? await submit(position, 'review', () => provider.review(paragraph, mechanical, prior, contextParagraphs, signal)) : [];
        newClaims = mechanical.filter((candidate, index) => decisions.find(d => d.index === index)?.verdict === 'supported').map(candidate => ({
          id: randomUUID(), ...candidate, derivedFrom: prior.map(claim => claim.id), evidence: candidate.evidence, availableThrough: position, revision: job!.revision
        }));
      }
      const allClaims = [...analysis.claims.filter(c => c.revision === job!.revision), ...newClaims];
      const totalClaims = allClaims.filter(c => c.availableThrough <= position && c.evidence.every(e => e.position <= position));
      if (!sample && job.summaryMode !== 'separate' && shouldSummarize(book, position)) {
        const text = await submit(position, 'summarize', () => provider.summarize('paragraph', [paragraph], totalClaims, signal));
        if (text && text.length <= 1200 && await submit(position, 'review-summary', () => provider.reviewSummary(text, [paragraph], signal))) newSummaries.push({ id: randomUUID(), level: 'paragraph', start: position, end: position, text, evidence: [{ position, quote: paragraph.text.slice(0, Math.min(180, paragraph.text.length)) }], availableThrough: position, revision: job!.revision, origin: 'model' });
      }
      const next = commitAnalysisCheckpoint(jobId, owner, position, newClaims, newSummaries);
      if (!next) throw new OwnershipLost();
      job = next;
    }
    finishAnalysisJob(jobId, owner, 'completed');
  } catch (error) {
    if (error instanceof OwnershipLost || signal.aborted) finishAnalysisJob(jobId, owner, 'cancelled', 'Book, ownership, or analysis revision changed.');
    else finishAnalysisJob(jobId, owner, 'failed', failText(error), error instanceof ProviderUnavailableError);
  } finally { clearInterval(heartbeat); }
}

function validateCandidates(candidates: Candidate[], paragraph: BookDetail['paragraphs'][number]): Candidate[] {
  return candidates.filter(candidate => typeof candidate.text === 'string' && candidate.text.trim().length > 0 && candidate.text.length <= 700 && candidate.subject.trim().length > 0 && candidate.subject.length <= 160 && candidate.predicate.trim().length > 0 && candidate.predicate.length <= 120 && candidate.object.trim().length > 0 && candidate.object.length <= 160 && candidate.attribution.length <= 120 && candidate.evidence.length > 0 && candidate.evidence.length <= 3 && candidate.evidence.every(e => e.position === paragraph.position && e.quote.length > 0 && e.quote.length <= 1_500 && paragraph.text.includes(e.quote)));
}

function shouldSummarize(book: BookDetail, position: number) {
  return position === book.paragraphCount || book.scenes.some(scene => scene.end === position) || book.chapters.some(chapter => chapter.end === position);
}

export function analysisJob(bookId: string): AnalysisJob | null { return visibleAnalysisJob(getBookJob(bookId)); }
