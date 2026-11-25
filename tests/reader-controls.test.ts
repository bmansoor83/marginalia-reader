import test from 'node:test';
import assert from 'node:assert/strict';
import { bindReaderKeyboard, bindSemanticPinch, type ReaderCommand } from '../src/lib/reader/input-controls';

function send(target: EventTarget, type: string, properties: Record<string, unknown> = {}) {
  const event = new Event(type, { cancelable: true });
  for (const [name, value] of Object.entries(properties)) Object.defineProperty(event, name, { value });
  target.dispatchEvent(event);
  return event;
}
const touches = (gap: number) => [{ clientX: 0, clientY: 0 }, { clientX: gap, clientY: 0 }];
const settle = () => new Promise(resolve => setTimeout(resolve, 210));

test('keyboard controls work on independent document targets and preserve native form/browser shortcuts', () => {
  const doc = new EventTarget();
  const commands: ReaderCommand[] = [];
  const stop = bindReaderKeyboard(doc, command => { commands.push(command); return true; });
  assert.equal(send(doc, 'keydown', { key: 'ArrowRight' }).defaultPrevented, true);
  send(doc, 'keydown', { key: 'PageUp' });
  send(doc, 'keydown', { key: '-' });
  send(doc, 'keydown', { key: '+' });
  send(doc, 'keydown', { key: '0' });
  assert.equal(send(doc, 'keydown', { key: '+', ctrlKey: true }).defaultPrevented, false);
  assert.equal(send(doc, 'keydown', { key: 'ArrowLeft', metaKey: true }).defaultPrevented, false);
  assert.equal(send(doc, 'keydown', { key: 'ArrowRight', shiftKey: true }).defaultPrevented, false);
  send(doc, 'keydown', { key: 'ArrowRight', repeat: true });
  send(doc, 'keydown', { key: 'ArrowRight', isComposing: true });
  send(doc, 'keydown', { key: 'ArrowRight', target: { closest: () => ({ tagName: 'INPUT' }) } });
  assert.deepEqual(commands, ['next', 'previous', 'zoom-out', 'zoom-in', 'full-text']);
  stop();
  assert.equal(send(doc, 'keydown', { key: 'ArrowRight' }).defaultPrevented, false);
});

test('keyboard does not consume commands blocked by an open reader panel', () => {
  const doc = new EventTarget();
  const stop = bindReaderKeyboard(doc, () => false);
  assert.equal(send(doc, 'keydown', { key: 'ArrowRight' }).defaultPrevented, false);
  stop();
});

test('touch pinch commits one level on release, ignoring jitter, single touches and cancellation', () => {
  const body = new EventTarget();
  const commands: string[] = [];
  const stop = bindSemanticPinch(body, command => commands.push(command));
  assert.equal(send(body, 'touchstart', { touches: touches(100).slice(0, 1) }).defaultPrevented, false);
  send(body, 'touchstart', { touches: touches(100) });
  send(body, 'touchmove', { touches: touches(70) });
  assert.deepEqual(commands, []); // Do not unmount the EPUB during the gesture.
  send(body, 'touchend', { touches: [] });
  send(body, 'touchend', { touches: [] });
  send(body, 'touchstart', { touches: touches(100) });
  send(body, 'touchmove', { touches: touches(140) });
  send(body, 'touchend', { touches: [] });
  send(body, 'touchstart', { touches: touches(100) });
  send(body, 'touchmove', { touches: touches(95) });
  send(body, 'touchend', { touches: [] });
  send(body, 'touchstart', { touches: touches(100) });
  send(body, 'touchmove', { touches: touches(60) });
  send(body, 'touchcancel');
  send(body, 'touchend', { touches: [] });
  assert.deepEqual(commands, ['zoom-out', 'zoom-in']);
  stop();
});

test('trackpad pinch combines wheel events into one step while ordinary scrolling stays native', async () => {
  const body = new EventTarget();
  const commands: string[] = [];
  const stop = bindSemanticPinch(body, command => commands.push(command));
  assert.equal(send(body, 'wheel', { deltaY: 70 }).defaultPrevented, false);
  assert.equal(send(body, 'wheel', { ctrlKey: true, deltaY: 15 }).defaultPrevented, true);
  send(body, 'wheel', { ctrlKey: true, deltaY: 20 });
  send(body, 'wheel', { ctrlKey: true, deltaY: 12 });
  await settle();
  assert.deepEqual(commands, ['zoom-out']);
  send(body, 'wheel', { ctrlKey: true, deltaY: -40 });
  await settle();
  assert.deepEqual(commands, ['zoom-out', 'zoom-in']);
  send(body, 'wheel', { ctrlKey: true, deltaY: 40 });
  stop();
  await settle();
  assert.deepEqual(commands, ['zoom-out', 'zoom-in']); // No stale callback after leaving a view.
});

test('WebKit gesture events do not duplicate their accompanying touch/wheel events', async () => {
  const body = new EventTarget();
  const commands: string[] = [];
  const stop = bindSemanticPinch(body, command => commands.push(command));
  send(body, 'touchstart', { touches: touches(100) });
  send(body, 'gesturestart');
  send(body, 'touchmove', { touches: touches(60) });
  send(body, 'gesturechange', { scale: .6 });
  send(body, 'wheel', { ctrlKey: true, deltaY: 50 });
  send(body, 'touchend', { touches: [] });
  send(body, 'gestureend', { scale: .6 });
  send(body, 'wheel', { ctrlKey: true, deltaY: 50 });
  await settle();
  assert.deepEqual(commands, ['zoom-out']);
  stop();
});
