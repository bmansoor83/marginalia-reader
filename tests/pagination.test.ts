import test from 'node:test';
import assert from 'node:assert/strict';
import { firstVisibleParagraph, visibleParagraphs } from '../src/lib/reader/visible-paragraph';

test('the next column cannot replace the paragraph visible beneath a chapter heading', () => {
  const viewport = { left: 300, right: 960, top: 130, bottom: 630 };
  assert.equal(firstVisibleParagraph([
    { position: 1, rects: [{ left: 330, right: 930, top: 280, bottom: 350 }] },
    { position: 4, rects: [{ left: 990, right: 1590, top: 150, bottom: 220 }] },
  ], viewport), 1);
});

test('paragraph zoom includes every visible paragraph in source order, once, without adjoining columns', () => {
  const viewport = { left: 300, right: 960, top: 130, bottom: 630 };
  const page = visibleParagraphs([
    { position: 3, rects: [{ left: 330, right: 930, top: 310, bottom: 400 }] },
    { position: 2, rects: [{ left: 330, right: 930, top: 100, bottom: 180 }] },
    { position: 2, rects: [{ left: 330, right: 930, top: 100, bottom: 180 }] },
    { position: 4, rects: [{ left: 330, right: 930, top: 580, bottom: 720 }] },
    { position: 5, rects: [{ left: 990, right: 1590, top: 150, bottom: 220 }] },
    { position: 1, rects: [{ left: -330, right: 270, top: 200, bottom: 310 }] },
  ], viewport);
  assert.deepEqual(page, [2,3,4]);
  assert.deepEqual(visibleParagraphs([], viewport), []);
});

test('a paragraph continuing in a visible fragment remains the reading anchor after a page turn', () => {
  const viewport = { left: 300, right: 960, top: 130, bottom: 630 };
  assert.equal(firstVisibleParagraph([
    { position: 1, rects: [{ left: -330, right: 270, top: 180, bottom: 300 }] },
    { position: 2, rects: [{ left: -330, right: 270, top: 350, bottom: 620 }, { left: 330, right: 930, top: 150, bottom: 190 }] },
    { position: 3, rects: [{ left: 330, right: 930, top: 210, bottom: 320 }] },
  ], viewport), 2);
  assert.equal(firstVisibleParagraph([], viewport), null);
});
