'use client';

import { LoaderCircle, ZoomIn } from 'lucide-react';
import type { Paragraph, Summary } from '@/lib/contracts';
import { buildEditorialUnits, buildEditorialParagraphRows, type EditorialParagraphRow } from '@/lib/reader/editorial-units';

type Props = {
  paragraphs: Paragraph[];
  sourceParagraphs?: Paragraph[];
  revision?: number;
  rows?: EditorialParagraphRow[];
  summaries: Summary[];
  cutoff: number;
  layered: boolean;
  busy: boolean;
  onJump: (position: number) => void;
  onPrepare?: () => void;
};

export function ParagraphCanvas({ paragraphs, sourceParagraphs = paragraphs, revision, rows, summaries, cutoff, layered, busy, onJump, onPrepare }: Props) {
  const entries = (rows ?? buildEditorialParagraphRows(paragraphs, summaries, cutoff, revision, buildEditorialUnits(sourceParagraphs)))
    .filter(row => row.end <= cutoff);
  const lastPosition = sourceParagraphs.at(-1)?.position ?? 0;
  const atBoundary = cutoff < lastPosition && (cutoff === 0 || paragraphs.some(p => p.position >= cutoff));

  return (
    <section className="paragraph-canvas" aria-label="Paragraph summaries">
      {entries.map(({ paragraph, end, text, summary }) => (
        <article className="paragraph-entry" key={paragraph.id}>
          <header className="paragraph-entry-header">
            <span>{end === paragraph.position ? `Paragraph ${paragraph.position}` : `Paragraphs ${paragraph.position}–${end}`}{summary?.origin === 'extract' && ' · In the author’s words'}</span>
            <button className="paragraph-return" type="button" onClick={() => onJump(paragraph.position)}
              aria-label={`Return to paragraph ${paragraph.position}`} title="Read in book">
              <ZoomIn size={16} aria-hidden="true" />
            </button>
          </header>
          <div className={layered ? 'paragraph-synopsis is-layered' : 'paragraph-synopsis'}>
            {layered && <p className="paragraph-source" aria-hidden="true" inert>{text}</p>}
            <div className="paragraph-summary-panel">
              {summary ? <p className="paragraph-summary-copy">{summary.text}</p>
                : <p className="paragraph-summary-missing">A synopsis for this paragraph is not ready yet.</p>}
            </div>
          </div>
        </article>
      ))}
      {onPrepare && entries.some(row => !row.summary) && (
        <div className="paragraph-prepare-wrap">
          <button className="button button-subtle paragraph-prepare" type="button" onClick={onPrepare} disabled={busy}>
            {busy && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
            {busy ? 'Preparing page summaries…' : 'Prepare page summaries'}
          </button>
        </div>
      )}
      {atBoundary && (
        <p className="paragraph-progress" role="status">
          {cutoff > 0 ? `Your reading progress ends at paragraph ${cutoff}. ` : 'You’re at the start of the book. '}
          Read on in the full text to unlock more summaries.
        </p>
      )}
    </section>
  );
}
