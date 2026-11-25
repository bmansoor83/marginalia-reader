'use client';

import { useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { BookDetail, ReaderPreferences } from '@/lib/contracts';
import { visibleParagraphs } from '@/lib/reader/visible-paragraph';
import { bindReaderKeyboard, bindSemanticPinch, type ReaderCommand } from '@/lib/reader/input-controls';

import { selectedPassage, type ReaderSelection } from '@/lib/reader/passage-selection';

type Props = {
  onSelection: (selection:ReaderSelection|null) => void;
  book: BookDetail;
  position: number;
  cfi: string;
  preferences: ReaderPreferences;
  readingPage: boolean;
  onPosition: (position: number, cfi: string) => void;
  onPageTurn: (actions: { prev: () => void; next: () => void }) => void;
  onCommand: (command: ReaderCommand) => boolean;
  onVisibleParagraphs: (positions: number[]) => void;
};

// Keep epub.js's dynamic rendering objects inside this adapter.
export function EpubSurface(props: Props) {
  const { book, position, cfi, preferences } = props;
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const display = useRef<(() => Promise<void>) | null>(null);
  const remeasure = useRef<(() => void) | null>(null);
  const applyTheme = useRef<(() => void) | null>(null);
  const lastReported = useRef({ position: 0, cfi: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    let epub: any;
    let instance: any;
    let opening: Promise<unknown> | undefined;
    let observer: ResizeObserver | undefined;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let anchor = '';
    let followingTurn = false;
    let alignAfterLayout = false;
    let navigationVersion = 0;
    let turns = Promise.resolve();
    const cancelPendingTurns = () => {
      navigationVersion++;
      followingTurn = false;
    };
    const inputBindings = new Map<Document, { read:()=>ReaderSelection|null; dispose:()=>void }>();
    const reportError = (reason: unknown) => {
      if (!alive) return;
      setLoading(false);
      setError(reason instanceof Error ? reason.message : 'This EPUB could not be opened.');
    };
    setLoading(true);
    setError('');
    void (async () => {
      const module = await import('epubjs');
      if (!alive || !host.current) return;
      const ePub = module.default;
      epub = ePub();
      // Explicit open propagates errors; constructor opening emits an event instead.
      opening = epub.open(book.epubUrl, 'epub').then(() => epub.ready);
      await opening;
      if (!alive || !host.current) return;
      const viewport = host.current;
      let width = viewport.clientWidth, height = viewport.clientHeight;
      instance = epub.renderTo(viewport, {
        width, height, flow: 'paginated', spread: 'none', resizeOnOrientationChange: false,
        allowScriptedContent: false,
      });
      const paragraphsById = new Map(book.paragraphs.map(p => [p.id,p]));
      instance.hooks.content.register((content: { document: Document; sectionIndex:number; cfiFromRange:(r:Range)=>string; on: (event: string, listener: () => void) => void }) => {
        if (!alive || inputBindings.has(content.document)) return;
        content.on('linkClicked', () => { cancelPendingTurns(); followingTurn = true; });
        const doc = content.document;
        doc.documentElement.style.touchAction = 'pan-y';
        doc.body.style.touchAction = 'pan-y';
        const keyboard = bindReaderKeyboard(doc, command => latest.current.onCommand(command));
        const pinch = bindSemanticPinch(doc, command => { latest.current.onCommand(command); });
        const spineHref = epub.spine.get(content.sectionIndex)?.href;
        const paragraphFor = (id:string) => {
          const p = paragraphsById.get(id);
          return p && targetFor(p.href).split('#')[0] === spineHref ? p : undefined;
        };
        const read = () => selectedPassage(doc, paragraphFor, r => content.cfiFromRange(r));
        const selectionChanged = () => { if (alive) latest.current.onSelection(read()); };
        // Read the native word range after the browser's default double-click action.
        // A repeated selection need not produce a new selectionchange event.
        let selectionFrame = 0;
        const afterClick = () => {
          cancelAnimationFrame(selectionFrame);
          selectionFrame = requestAnimationFrame(selectionChanged);
        };
        doc.addEventListener('selectionchange', selectionChanged);
        doc.addEventListener('dblclick', afterClick);
        inputBindings.set(doc, {read, dispose:() => {
          keyboard(); pinch(); cancelAnimationFrame(selectionFrame);
          doc.removeEventListener('selectionchange', selectionChanged);
          doc.removeEventListener('dblclick', afterClick);
        }});
      });
      instance.on('removed', () => {
        for (const [doc, {dispose}] of inputBindings) {
          if (!doc.defaultView?.frameElement?.isConnected) { dispose(); inputBindings.delete(doc); }
        }
      });
      const normalize = (href: string) => decodeURIComponent(href.split('#')[0]).replace(/^\/+/, '');
      const targetFor = (raw: string) => {
        const [sourcePath, fragment] = raw.split('#');
        const source = normalize(sourcePath);
        const matches = epub.spine.spineItems.filter((item: any) =>
          normalize(String(item.url || '')) === source || normalize(item.href) === source ||
          source.endsWith('/' + normalize(item.href)));
        if (matches.length !== 1) throw new Error('This paragraph could not be located in the EPUB spine.');
        return matches[0].href + (fragment ? '#' + fragment : '');
      };
      applyTheme.current = () => {
        if (!host.current) return;
        cancelPendingTurns();
        const prefs = latest.current.preferences;
        const colors = getComputedStyle(host.current.closest('.reader-app') || host.current);
        instance.themes.default({
          html: { 'color-scheme': colors.colorScheme, background: colors.backgroundColor, color: colors.color },
          body: {
            'font-family': prefs.font === 'serif' ? "Georgia, 'Times New Roman', serif" : 'Arial, sans-serif',
            'font-size': prefs.size + 'px', 'line-height': '1.8', color: colors.color,
            background: colors.backgroundColor, padding: '2rem !important', margin: '0 !important',
          },
          p: { margin: '0 0 1.35em' },
          '::selection': { 'background-color': colors.getPropertyValue('--reader-accent').trim(), color: colors.backgroundColor },
        });
        instance.themes.fontSize(prefs.size + 'px');
        // Theme changes reflow text without necessarily emitting a relocation.
        void instance.reportLocation();
      };
      applyTheme.current();
      const positions = new Map(book.paragraphs.map(paragraph => [paragraph.id, paragraph.position]));
      instance.on('relocated', (location: any) => {
        if (!alive || !host.current) return;
        // A layout report can follow a click without navigation. Keep an eligible
        // on-screen range anchored to its new coordinates instead of hiding Explain.
        let selected:ReaderSelection|null = null;
        if (!followingTurn) for (const content of instance.getContents()) {
          selected = inputBindings.get(content.document)?.read() ?? null;
          if (selected) break;
        }
        latest.current.onSelection(selected);
        // epub.js targets a fresh iframe before its content/theme hooks finish.
        // Once it has real columns, align that same target once in the laid-out view.
        if (alignAfterLayout) {
          alignAfterLayout = false;
          if (!followingTurn && anchor) {
            void instance.display(anchor).catch(reportError);
            return;
          }
        }
        const viewport = host.current.getBoundingClientRect();
        const candidates: Array<{ position: number; rects: Array<{ left: number; right: number; top: number; bottom: number }> }> = [];
        for (const content of instance.getContents()) {
          const frame = content.window?.frameElement as HTMLIFrameElement | null;
          if (!frame) continue;
          const frameRect = frame.getBoundingClientRect();
          for (const element of Array.from(content.document.querySelectorAll('[id]')) as HTMLElement[]) {
            const paragraphPosition = positions.get(element.id);
            if (!paragraphPosition) continue;
            // Publisher IDs remain on paragraphs; our separate anchor is then a zero-size span.
            const block = element.tagName.toLowerCase() === 'span' ? element.parentElement! : element;
            const rects = Array.from(block.getClientRects()).map(rect => ({
              left: frameRect.left + rect.left, right: frameRect.left + rect.right,
              top: frameRect.top + rect.top, bottom: frameRect.top + rect.bottom,
            }));
            candidates.push({ position: paragraphPosition, rects });
          }
        }
        const visible = visibleParagraphs(candidates, viewport);
        const paragraph = visible[0];
        latest.current.onVisibleParagraphs(visible);
        // Reflow can put an earlier paragraph at the top. Only navigation
        // should replace the reader's anchor with that page's first word.
        if (paragraph === undefined || !followingTurn) return;
        const next = { position: paragraph, cfi: String(location.start?.cfi || '') };
        anchor = next.cfi || targetFor(book.paragraphs[paragraph - 1].href);
        lastReported.current = next;
        latest.current.onPosition(next.position, next.cfi);
      });
      display.current = async () => {
        const state = latest.current;
        const paragraph = book.paragraphs.find(item => item.position === state.position);
        if (!paragraph || !alive) return;
        cancelPendingTurns();
        alignAfterLayout = true;
        lastReported.current = {position: 0, cfi: ''};
        if (state.cfi) {
          anchor = state.cfi;
          try { await instance.display(anchor); return; } catch { /* Recover a stale CFI with its paragraph anchor. */ }
        }
        anchor = targetFor(paragraph.href);
        await instance.display(anchor);
      };
      const turnPage = (direction: 'prev' | 'next') => {
        const version = navigationVersion;
        turns = turns.then(async () => {
          if (!alive || version !== navigationVersion) return;
          followingTurn = true;
          await instance[direction]();
          // epub.js reports the new columns on the next animation frame.
          // Let that report settle before the next queued turn.
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }).catch(reason => { cancelPendingTurns(); reportError(reason); });
      };
      latest.current.onPageTurn({ prev: () => turnPage('prev'), next: () => turnPage('next') });
      remeasure.current = () => { void instance.reportLocation(); };
      await display.current();
      if (!alive) return;
      setLoading(false);
      // Side panels and the mobile browser chrome can resize the page even
      // when there is no window resize event. Repaginate once a drag settles.
      observer = new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (!alive || !viewport.clientWidth || !viewport.clientHeight ||
              (width === viewport.clientWidth && height === viewport.clientHeight)) return;
          width = viewport.clientWidth;
          height = viewport.clientHeight;
          cancelPendingTurns();
          alignAfterLayout = true;
          const needsDisplay = !instance.location?.start;
          instance.resize(width, height, anchor);
          if (needsDisplay) void instance.display(anchor).catch(reportError);
        }, 80);
      });
      observer.observe(viewport);
    })().catch(reportError);
    return () => {
      alive = false;
      observer?.disconnect();
      clearTimeout(resizeTimer);
      remeasure.current = null;
      display.current = null;
      applyTheme.current = null;
      latest.current.onPageTurn({ prev: () => {}, next: () => {} });
      for (const {dispose} of inputBindings.values()) dispose();
      inputBindings.clear();
      const release = () => {
        // epub.js leaves rendition tasks queued after destroy. A quick quote jump can
        // otherwise start an old rendition on the next frame after its book is gone.
        instance?.q.clear();
        try { epub?.destroy(); } catch { /* An interrupted load may already have released its views. */ }
      };
      if (opening && !instance) void opening.then(release, release);
      else release();
    };
  }, [book.id, attempt]);

  useEffect(() => {
    if (!display.current || (lastReported.current.position === position && lastReported.current.cfi === cfi)) return;
    void display.current().catch(reason => setError(reason instanceof Error ? reason.message : 'Unable to open this paragraph.'));
  }, [position, cfi]);

  useEffect(() => { if (props.readingPage) remeasure.current?.(); }, [props.readingPage]);

  useEffect(() => { applyTheme.current?.(); }, [preferences.font, preferences.size, preferences.theme]);

  return <div className="epub-viewport" ref={host} aria-label="EPUB reading view" aria-busy={loading}>
    {loading && !error && <div className="epub-error" role="status">Opening book text…</div>}
    {error && <div className="epub-error" role="alert">
      <BookOpen size={22} /><p>The book content could not be opened.</p><small>{error}</small>
      <button className="button button-subtle" onClick={() => setAttempt(value => value + 1)}>Try again</button>
    </div>}
  </div>;
}

