'use client';

import { LoaderCircle, ZoomIn } from 'lucide-react';
import type { BookDetail, ChapterFinding, ChapterReview, Summary, SummaryLevel } from '@/lib/contracts';
import { ChapterReviewPanel } from '@/components/chapter-review-panel';
import { childUnits, summaryForUnit, type SummaryUnit } from '@/lib/reader/hierarchy';
import { buildEditorialUnits, preparedEditorialGroup } from '@/lib/reader/editorial-units';

type Props = {
  book: BookDetail;
  unit: SummaryUnit | null;
  summaries: Summary[];
  layered: boolean;
  busy: boolean;
  onZoom: (position: number, level: SummaryLevel | 'text') => void;
  onPrepare: () => void;
  review?: ChapterReview;
  onReview?: (findingId: string, decision: ChapterFinding['decision']) => Promise<void>;
  onJump?: (position: number) => void;
};
const rangeLabel = (unit: SummaryUnit) => unit.start === unit.end ? `Paragraph ${unit.start}` : `Paragraphs ${unit.start}–${unit.end}`;

export function HierarchyCanvas({ book, unit, summaries, layered, busy, onZoom, onPrepare, review, onReview, onJump }: Props) {
  if (!unit) return <section className="hierarchy-canvas hierarchy-empty" role="status"><p>Open this passage in full text to see its summaries.</p></section>;
  const editorial = buildEditorialUnits(book.paragraphs);
  const readySummary = (part: SummaryUnit) => {
    if (part.level === 'paragraph' && part.end > part.start) {
      const group = editorial.find(group => group.start === part.start && group.end === part.end);
      return group ? preparedEditorialGroup(summaries, group, part.end, book.revision) : undefined;
    }
    return summaryForUnit(summaries, part, book.revision);
  };
  const children = childUnits(book, unit, summaries);
  const aggregate = readySummary(unit);
  const missing = !aggregate || children.some(child => !readySummary(child)
    || (layered && childUnits(book, child, summaries).some(part => !readySummary(part))));
  return (
    <section className={`hierarchy-canvas hierarchy-${unit.level}`} aria-label={`${unit.level} overview`}>
      <header className="hierarchy-heading">
        <div><span className="hierarchy-kicker">{unit.level}{unit.partial ? ' so far' : ''}</span><h1>{unit.label}</h1></div>
        <span className="hierarchy-range">{rangeLabel(unit)}</span>
      </header>
      {aggregate && <p className="hierarchy-overview">{aggregate.text}</p>}
      {aggregate && unit.level === 'chapter' && !unit.partial && review && onReview && onJump && <ChapterReviewPanel review={review} onDecision={onReview} onJump={onJump}/>}
      <div className="hierarchy-children">
        {children.map(child => {
          const summary = readySummary(child);
          const beneath = childUnits(book, child, summaries).map(part => ({ part, summary: readySummary(part) }));
          const source = child.level === 'paragraph' ? book.paragraphs.filter(paragraph => paragraph.position >= child.start && paragraph.position <= child.end).map(paragraph => paragraph.text).join(' ') : undefined;
          return (
            <article key={child.key} className={`hierarchy-entry${layered ? ' is-layered' : ''}`}>
              {layered && <div className="hierarchy-underlay" aria-hidden="true" inert>
                {source ? <p>{source}</p> : beneath.map(({ part, summary: subsummary }) => <div className="hierarchy-underlay-unit" key={part.key}>
                  <span>{part.label}</span><p>{subsummary?.text || 'Synopsis not prepared'}</p>
                </div>)}
              </div>}
              <header className="hierarchy-entry-header">
                <div><span>{child.label}{child.partial ? ' · so far' : ''}</span>{child.level !== 'paragraph' && <small>{rangeLabel(child)}</small>}</div>
                <button className="paragraph-return" type="button" onClick={() => onZoom(child.start, child.level === 'paragraph' ? 'text' : child.level)} aria-label={`Zoom into ${child.label.toLowerCase()}`} title={`Zoom into ${child.label.toLowerCase()}`}><ZoomIn size={16} aria-hidden="true"/></button>
              </header>
              <div className="hierarchy-glass">
                <p className={summary ? 'hierarchy-copy' : 'hierarchy-missing'}>{summary?.text || (book.preparedOnly ? 'No reviewed synopsis at this reading point.' : 'Synopsis not prepared yet.')}</p>
              </div>
            </article>
          );
        })}
      </div>
      {missing && !book.preparedOnly && <div className="paragraph-prepare-wrap"><button className="button button-subtle" type="button" disabled={busy} onClick={onPrepare}>
        {busy && <LoaderCircle className="spin" size={14} aria-hidden="true"/>}{busy ? 'Preparing summaries…' : aggregate || children.some(child => readySummary(child)) ? 'Prepare remaining summaries' : 'Prepare summaries'}
      </button></div>}
    </section>
  );
}
