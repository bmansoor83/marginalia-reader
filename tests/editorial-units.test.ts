import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEditorialUnits, buildEditorialParagraphRows, preparedEditorialGroup } from '../src/lib/reader/editorial-units';
import type { Paragraph, Summary } from '../src/lib/contracts';

export const fragments = (texts: string[]): Paragraph[] => texts.map((text, index) => ({ id: `p${index + 1}`, position: index + 1, chapterId: 'c', sceneId: 's', href: '', text, html: `<p>${text}</p>` }));
export const preparedGroup = (paragraphs: Paragraph[]): Summary => ({ id: 'group', level: 'paragraph', start: paragraphs[0].position, end: paragraphs.at(-1)!.position,
  text: paragraphs.map(p => p.text).join(' '), evidence: paragraphs.map(p => ({ position: p.position, quote: p.text })), availableThrough: paragraphs.at(-1)!.position, revision: 2, origin: 'extract' });

test('complete isolated-word typography becomes one source-only editorial unit', () => {
  assert.deepEqual(buildEditorialUnits(fragments(['Life', 'before', 'death.'])), [{ start: 1, end: 3, kind: 'fragment', text: 'Life before death.' }]);
});

test('short dialogue and ornaments preserve exact originals while long prose needs condensation', () => {
  const originals = [' “No.” ', '* * *', 'He waited.', 'A long paragraph '.repeat(20)];
  const units = buildEditorialUnits(fragments(originals));
  assert.deepEqual(units.map(unit => unit.kind), ['original', 'ornament', 'original', 'condense']);
  assert.deepEqual(units.map(unit => unit.text), originals);
});

test('quotes, sentence boundaries, gaps, scenes, chapters and incomplete groups prevent stitching', () => {
  for (const texts of [['“Life', 'before', 'death.”'], ['Life.', 'Before.', 'Death.'], ['Life', 'before', 'death']]) {
    assert.equal(buildEditorialUnits(fragments(texts)).some(unit => unit.kind === 'fragment'), false);
  }
  for (const field of ['sceneId', 'chapterId', 'position'] as const) {
    const paragraphs = fragments(['Life', 'before', 'death.']);
    Object.assign(paragraphs[1], { [field]: field === 'position' ? 7 : 'other' });
    assert.equal(buildEditorialUnits(paragraphs).some(unit => unit.kind === 'fragment'), false);
  }
});

test('a prepared group must cover every source position with exact text and current eligible evidence', () => {
  const paragraphs = fragments(['Life', 'before', 'death.']);
  const unit = buildEditorialUnits(paragraphs)[0];
  const ready = preparedGroup(paragraphs);
  assert.equal(preparedEditorialGroup([ready], unit, 3, 2), ready);
  for (const invalid of [{ ...ready, origin: 'model' as const }, { ...ready, text: 'A paraphrase.' }, { ...ready, revision: 1 }, { ...ready, evidence: ready.evidence.slice(0, 1) }, { ...ready, evidence: [...ready.evidence, { position: 4, quote: 'future' }] }]) {
    assert.equal(preparedEditorialGroup([invalid], unit, 3, 2), undefined);
  }
  assert.equal(preparedEditorialGroup([ready], unit, 2, 2), undefined);
});

test('short balanced dialogue preserves up to 25 words with brief attribution', () => {
  const dialogue = [
    '“I will bring the lantern to the old gate before the tide returns,” Mira said.',
    '"We should cross the bridge before the evening bells begin to ring," said Tavi.',
    'Mira said, “We should cross the bridge before the evening bells begin to ring.”',
    '“We can’t leave the lantern here while the gate is still open,” Mira said.',
    '‘We should cross the bridge before the evening bells begin to ring,’ said Tavi.',
    `“${Array(25).fill('go').join(' ')}”`,
    `“${'a'.repeat(188)}”`,
  ];
  for (const text of dialogue) {
    const [unit] = buildEditorialUnits(fragments([text]));
    assert.equal(unit.kind, 'original', text);
    assert.equal(unit.text, text);
  }
});

test('dialogue thresholds reject overlong, unbalanced, and mostly narrative quoted text', () => {
  const rejected = [
    `“${Array(26).fill('go').join(' ')}”`,
    `“${'a'.repeat(189)}”`,
    `“${Array(20).fill('lanterns').join(' ')}” Mira said softly.`,
    '“We should cross the bridge before the evening bells begin to ring, Mira said.',
    '"We should cross the bridge before the evening bells begin to ring,” Mira said.',
    'The courier placed a note marked “urgent” on the table beside the cracked brass lantern.',
    'The courier carried the lantern across the bridge before the evening bells began to ring.',
  ];
  for (const text of rejected) assert.equal(buildEditorialUnits(fragments([text]))[0].kind, 'condense', text);
  assert.equal(buildEditorialUnits(fragments(['word '.repeat(12).trim()]))[0].kind, 'original');
  assert.equal(buildEditorialUnits(fragments(['word '.repeat(13).trim()]))[0].kind, 'condense');
});


test('shared page rows keep a prepared group atomic and preserve independent baseline summaries', () => {
  const source = fragments(['Life', 'before', 'death.']);
  const units = buildEditorialUnits(source);
  const group = preparedGroup(source);
  const singles = source.map(p => ({ ...group, id: p.id, start: p.position, end: p.position,
    text: p.text, availableThrough: p.position, evidence: [{ position: p.position, quote: p.text }] }));
  const rows = buildEditorialParagraphRows(source, [...singles, group], 3, 2, units);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].paragraph.position, 1, 'group navigation targets its first source paragraph');
  assert.equal(rows[0].end, 3);
  assert.equal(rows[0].summary, group);
  for (const visible of [source.slice(1), [source[0], source[2]]]) {
    const partial = buildEditorialParagraphRows(visible, [...singles, group], 3, 2, units);
    assert.equal(partial.length, visible.length);
    assert.ok(partial.every(row => row.paragraph.position === row.end && row.summary !== group));
  }
  assert.deepEqual(buildEditorialParagraphRows(source, singles, 3, 2, units).map(row => row.summary?.text), source.map(p => p.text));
  assert.ok(buildEditorialParagraphRows(source, [...singles, group], 2, 2, units).every(row => row.summary !== group));
});
