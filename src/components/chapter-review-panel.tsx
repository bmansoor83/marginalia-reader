'use client';

import { useId, useRef, useState } from 'react';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import type { ChapterFinding, ChapterReview } from '@/lib/contracts';

export function ChapterReviewPanel({ review, onDecision, onJump }: {
  review: ChapterReview;
  onDecision: (findingId: string, decision: ChapterFinding['decision']) => Promise<void>;
  onJump: (position: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const active = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  async function decide(finding: ChapterFinding, decision: ChapterFinding['decision']) {
    if (active.current) return;
    active.current = true;
    setPending(finding.id);
    setError('');
    try { await onDecision(finding.id, decision); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this review. Try again.'); }
    finally { active.current = false; setPending(''); }
  }
  return <div className="chapter-review">
    <button ref={toggle} type="button" className="chapter-review-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
      Review recap <ChevronDown size={13} aria-hidden="true" className={open ? 'is-open' : ''}/>
    </button>
    {open && <section id={panelId} className="chapter-review-panel" aria-label="Chapter recap review" onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false); toggle.current?.focus(); }
    }}>
      <p className="chapter-review-intro">Check each finding against the chapter. Your choices are saved with this recap.</p>
      {review.findings.length === 0 && <p>No findings need review for this recap.</p>}
      {review.findings.map((finding, index) => <article className="chapter-finding" key={finding.id} aria-label={`Finding ${index + 1}`} aria-busy={pending === finding.id}>
        <header><span>{finding.kind === 'false-alarm' ? 'Check passed' : finding.kind === 'detail' ? 'Detail to check' : 'Correction to check'}</span><span className="finding-decision">{finding.decision === 'pending' ? 'Awaiting review' : finding.decision === 'accepted' ? 'Accepted' : 'Dismissed'}</span></header>
        <details className="finding-details">
        <summary>{finding.issue}</summary>
        <p>{finding.assessment}</p>
        <details className="finding-reviewed">
          <summary>{finding.version === 'draft' ? 'Original draft' : 'Suggested version'} · {finding.kind === 'detail' ? 'reviewed recap' : 'reviewed wording'}</summary>
          <blockquote>{finding.reviewedText}</blockquote>
        </details>
        {finding.edit ? <div className="finding-edit">
          <div><strong>Replace</strong><p>{finding.edit.from || '(No existing wording)'}</p></div>
          <div><strong>With</strong><p>{finding.edit.to || '(Remove this wording)'}</p></div>
        </div> : <p className="finding-no-edit">Accepting records this check. The recap wording stays the same.</p>}
        <div className="finding-evidence"><h3>Chapter evidence</h3>
          {finding.evidence.map((evidence, evidenceIndex) => <blockquote key={`${evidence.position}:${evidenceIndex}`}><p>“{evidence.quote}”</p><button type="button" onClick={() => onJump(evidence.position)}>Paragraph {evidence.position}</button></blockquote>)}
        </div>
        <div className="finding-actions">
          {finding.decision === 'pending' ? <>
            <button type="button" disabled={Boolean(pending)} onClick={() => void decide(finding, 'accepted')}>Accept</button>
            <button type="button" disabled={Boolean(pending)} onClick={() => void decide(finding, 'dismissed')}>Dismiss</button>
          </> : <button type="button" disabled={Boolean(pending)} onClick={() => void decide(finding, 'pending')}>{finding.decision === 'accepted' ? 'Undo acceptance' : 'Reopen'}</button>}
          {pending === finding.id && <span role="status"><LoaderCircle size={13} className="spin" aria-hidden="true"/> Saving…</span>}
        </div>
        </details>
      </article>)}
      {error && <p className="chapter-review-error" role="alert">{error}</p>}
    </section>}
  </div>;
}
