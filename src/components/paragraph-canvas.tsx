'use client';

import { LoaderCircle, LockKeyhole, ZoomIn } from 'lucide-react';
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
  onPrepare: () => void;
};

export function ParagraphCanvas({ paragraphs, sourceParagraphs = paragraphs, revision, rows, summaries, cutoff, layered, busy, onJump, onPrepare }: Props) {
  const entries = rows ?? buildEditorialParagraphRows(paragraphs, summaries, cutoff, revision, buildEditorialUnits(sourceParagraphs));
  const needsPreparation = entries.some(({ paragraph, summary }) => paragraph.position <= cutoff && !summary);

  if (paragraphs.length === 0) {
    return (
      <div className="paragraph-canvas paragraph-canvas-empty" role="status">
        <p>No paragraphs are visible on this page.</p>
      </div>
    );
  }

  return (
    <section className="paragraph-canvas" aria-label="Paragraph summaries">
      {entries.map(({ paragraph, end, text, summary: readySummary }) => {
        const isRead = paragraph.position <= cutoff;
        const summary = isRead ? readySummary : undefined;

        return (
          <article className={`paragraph-entry${layered && isRead ? ' is-layered' : ''}`} key={paragraph.id}>
            {layered && isRead && (
              <p className="paragraph-source" aria-hidden="true" inert>
                {text}
              </p>
            )}

            <header className="paragraph-entry-header">
              <span>{end === paragraph.position ? `Paragraph ${paragraph.position}` : `Paragraphs ${paragraph.position}–${end}`}</span>
              {isRead ? (
                <button
                  className="paragraph-return"
                  type="button"
                  onClick={() => onJump(paragraph.position)}
                  aria-label={`Return to paragraph ${paragraph.position}`}
                  title={`Return to paragraph ${paragraph.position}`}
                >
                  <ZoomIn size={15} aria-hidden="true" />
                </button>
              ) : (
                <span className="paragraph-locked" aria-label="Beyond the furthest page opened" title="Beyond the furthest page opened">
                  <LockKeyhole size={13} aria-hidden="true" />
                </span>
              )}
            </header>

            {isRead ? (
              <div className="paragraph-summary-panel">
                {summary ? (
                  <p className="paragraph-summary-copy">{summary.text}</p>
                ) : (
                  <p className="paragraph-summary-missing">A synopsis for this paragraph is not ready yet.</p>
                )}
              </div>
            ) : (
              <p className="paragraph-original">{text}</p>
            )}
          </article>
        );
      })}

      {needsPreparation && (
        <div className="paragraph-prepare-wrap">
          <button className="button button-subtle paragraph-prepare" type="button" onClick={onPrepare} disabled={busy}>
            {busy && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
            {busy ? 'Preparing page summaries…' : 'Prepare page summaries'}
          </button>
        </div>
      )}
    </section>
  );
}
