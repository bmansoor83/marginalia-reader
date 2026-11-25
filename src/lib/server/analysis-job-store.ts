import { randomUUID } from 'node:crypto';
import type { AnalysisJob, Claim, Summary } from '../contracts';
import { getAnalysis, getBook, getBookJob, getJob, libraryDatabase as db, saveJob } from './storage';

// The lease is durable across route bundles and independent server processes. An
// in-flight marker survives lease expiry: another worker must never infer that a
// missing response means that the provider did not receive (and bill) a request.
export const ANALYSIS_LEASE_MS = 30_000;
const recoveryMessage = 'Analysis was interrupted after work may have reached the provider. Retry explicitly to continue; the unfinished paragraph may be charged again.';
db.exec(`CREATE TABLE IF NOT EXISTS analysis_job_execution (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, in_flight TEXT
);`);
type Execution = { owner: string | null; lease_until: number; in_flight: string | null };
const execution = (id: string) => db.prepare('SELECT owner,lease_until,in_flight FROM analysis_job_execution WHERE job_id=?').get(id) as Execution | undefined;
const stamp = () => new Date().toISOString();
function transaction<T>(action: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result = action(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Display an interrupted job without repairing or starting anything on reads. */
export function visibleAnalysisJob(job: AnalysisJob | null): AnalysisJob | null {
  if (!job) return null;
  // Read status and lease in one SQLite snapshot: completion can otherwise clear
  // ownership between the caller's job read and a separate lease read.
  const row = db.prepare('SELECT j.data,e.job_id AS execution_id,e.owner,e.lease_until,e.in_flight FROM jobs j LEFT JOIN analysis_job_execution e ON e.job_id=j.id WHERE j.id=?').get(job.id) as (Execution & { data: string; execution_id: string | null }) | undefined;
  if (!row) return null;
  job = JSON.parse(row.data) as AnalysisJob;
  const state = row.execution_id ? row : undefined;
  const unowned = !state?.owner || state.lease_until <= Date.now();
  const legacyUncertain = !state && ['running', 'failed', 'cancelled'].includes(job.status) && job.completedThrough < job.target;
  if (job.recoveryRequired || legacyUncertain || (state?.in_flight && unowned) || (job.status === 'running' && unowned)) {
    return { ...job, status: job.status === 'cancelled' ? 'cancelled' : 'failed', recoveryRequired: true, error: job.error || recoveryMessage };
  }
  if (job.status === 'queued' && unowned) return { ...job, resumeAvailable: true, error: 'Analysis is paused. Resume to continue from the saved paragraph checkpoint.' };
  return job;
}

export function createOrGetAnalysisJob(bookId: string, target: number, options: { summaryMode?: 'separate'; retry?: boolean }): AnalysisJob | null {
  return transaction(() => {
    const book = getBook(bookId);
    if (!book) return null;
    const current = getAnalysis(bookId);
    const prior = getBookJob(bookId);
    const shown = visibleAnalysisJob(prior);
    if (prior && prior.revision === book.revision) {
      if (shown?.recoveryRequired && !options.retry) return shown;
      const state = execution(prior.id);
      if (['queued', 'running'].includes(prior.status) && !shown?.recoveryRequired) return prior;
      // Explicit recovery fences the old owner, including a late response from
      // the same process. A live owner must finish/cancel before recovery.
      if (shown?.recoveryRequired && state?.owner && state.lease_until > Date.now() && prior.status !== 'cancelled' && prior.status !== 'failed') return prior;
      if (shown?.recoveryRequired) {
        saveJob({ ...prior, status: prior.status === 'cancelled' ? 'cancelled' : 'failed', recoveryRequired: true, error: recoveryMessage, updatedAt: stamp() });
        db.prepare('UPDATE analysis_job_execution SET owner=NULL,lease_until=0 WHERE job_id=?').run(prior.id);
      }
      if (prior.status === 'completed' && prior.completedThrough >= target) return prior;
    }
    const to = Math.max(0, Math.min(book.paragraphCount, Math.floor(target)));
    const job: AnalysisJob = { id: randomUUID(), bookId, target: to, completedThrough: current.revision === book.revision ? current.analysisThrough : 0,
      status: current.revision === book.revision && current.analysisThrough >= to ? 'completed' : 'queued', revision: book.revision,
      summaryMode: options.summaryMode, createdAt: stamp(), updatedAt: stamp() };
    saveJob(job);
    db.prepare('INSERT INTO analysis_job_execution(job_id) VALUES(?)').run(job.id);
    return job;
  });
}

/** Only this transaction can grant permission to make provider requests. */
export function acquireAnalysisJob(id: string, owner: string): AnalysisJob | null {
  return transaction(() => {
    let job = getJob(id);
    if (!job || !['queued', 'running'].includes(job.status) || job.recoveryRequired) return null;
    const state = execution(id);
    if (state?.owner && state.lease_until > Date.now()) return null;
    if ((state?.in_flight) || (job.status === 'running' && !state)) {
      saveJob({ ...job, status: 'failed', recoveryRequired: true, error: recoveryMessage, updatedAt: stamp() });
      return null;
    }
    const book = getBook(job.bookId);
    if (!book || book.revision !== job.revision) {
      saveJob({ ...job, status: 'cancelled', error: 'The book or analysis revision changed.', updatedAt: stamp() });
      return null;
    }
    const checkpoint = getAnalysis(job.bookId);
    job = { ...job, completedThrough: checkpoint.revision === job.revision ? Math.max(job.completedThrough, checkpoint.analysisThrough) : job.completedThrough,
      status: 'running', error: undefined, updatedAt: stamp() };
    saveJob(job);
    db.prepare('INSERT INTO analysis_job_execution(job_id,owner,lease_until,in_flight) VALUES(?,?,?,NULL) ON CONFLICT(job_id) DO UPDATE SET owner=excluded.owner,lease_until=excluded.lease_until,in_flight=NULL').run(id, owner, Date.now() + ANALYSIS_LEASE_MS);
    return job;
  });
}

function owned(id: string, owner: string): AnalysisJob | null {
  const job = getJob(id), state = execution(id);
  return job?.status === 'running' && state?.owner === owner && state.lease_until > Date.now() && getBook(job.bookId)?.revision === job.revision ? job : null;
}

export function renewAnalysisJob(id: string, owner: string): boolean {
  return transaction(() => {
    if (!owned(id, owner)) return false;
    db.prepare('UPDATE analysis_job_execution SET lease_until=? WHERE job_id=? AND owner=?').run(Date.now() + ANALYSIS_LEASE_MS, id, owner);
    return true;
  });
}

export function checkpointAnalysisSubmission(id: string, owner: string, position: number, phase: string): boolean {
  return transaction(() => {
    if (!owned(id, owner)) return false;
    db.prepare('UPDATE analysis_job_execution SET in_flight=?,lease_until=? WHERE job_id=? AND owner=?').run(JSON.stringify({ position, phase, startedAt: stamp() }), Date.now() + ANALYSIS_LEASE_MS, id, owner);
    return true;
  });
}

/** Publish the paragraph, job checkpoint, and cleared request marker atomically. */
export function commitAnalysisCheckpoint(id: string, owner: string, position: number, claims: Claim[], summaries: Summary[]): AnalysisJob | null {
  return transaction(() => {
    const job = owned(id, owner);
    if (!job) return null;
    const current = getAnalysis(job.bookId);
    if (current.revision !== job.revision || position !== job.completedThrough + 1) return null;
    const mergedClaims = new Map(current.claims.filter(c => c.revision === job.revision).map(c => [c.id, c]));
    const mergedSummaries = new Map(current.summaries.filter(s => s.revision === job.revision).map(s => [s.id, s]));
    // Preserve an independently installed checkpoint rather than overwriting it.
    if (current.analysisThrough < position) {
      for (const claim of claims) mergedClaims.set(claim.id, claim);
      for (const summary of summaries) mergedSummaries.set(summary.id, summary);
    }
    const through = Math.max(position, current.analysisThrough);
    db.prepare('INSERT INTO analysis(book_id,data) VALUES(?,?) ON CONFLICT(book_id) DO UPDATE SET data=excluded.data').run(job.bookId, JSON.stringify({ claims: [...mergedClaims.values()], summaries: [...mergedSummaries.values()], analysisThrough: through, revision: job.revision }));
    db.prepare("UPDATE books SET detail=json_set(detail,'$.analysisThrough',?) WHERE id=?").run(through, job.bookId);
    const next = { ...job, completedThrough: through, updatedAt: stamp() };
    saveJob(next);
    db.prepare('UPDATE analysis_job_execution SET in_flight=NULL WHERE job_id=? AND owner=?').run(id, owner);
    return next;
  });
}

export function finishAnalysisJob(id: string, owner: string, status: 'completed' | 'failed' | 'cancelled', error?: string, definitelyNotSubmitted = false): void {
  transaction(() => {
    const job = getJob(id), state = execution(id);
    // Fenced owners may neither publish nor overwrite a cancellation/retry.
    if (!job || job.status !== 'running' || state?.owner !== owner || state.lease_until <= Date.now()) return;
    if (getBook(job.bookId)?.revision !== job.revision) {
      status = 'cancelled';
      error = 'The book or analysis revision changed.';
    }
    const recoveryRequired = status !== 'completed' && Boolean(state.in_flight) && !definitelyNotSubmitted;
    saveJob({ ...job, status, error: recoveryRequired ? `${error || 'Analysis interrupted.'} ${recoveryMessage}` : error, recoveryRequired, updatedAt: stamp() });
    db.prepare('UPDATE analysis_job_execution SET owner=NULL,lease_until=0,in_flight=? WHERE job_id=? AND owner=?').run(recoveryRequired ? state.in_flight : null, id, owner);
  });
}

export function cancelStoredAnalysis(bookId: string): AnalysisJob | null {
  return transaction(() => {
    const job = getBookJob(bookId);
    if (!job || !['queued', 'running'].includes(job.status)) return visibleAnalysisJob(job);
    const state = execution(job.id);
    const recoveryRequired = Boolean(state?.in_flight) || (job.status === 'running' && !state);
    const cancelled: AnalysisJob = { ...job, status: 'cancelled', recoveryRequired, error: recoveryRequired ? recoveryMessage : undefined, updatedAt: stamp() };
    saveJob(cancelled);
    db.prepare('UPDATE analysis_job_execution SET owner=NULL,lease_until=0 WHERE job_id=?').run(job.id);
    return cancelled;
  });
}
