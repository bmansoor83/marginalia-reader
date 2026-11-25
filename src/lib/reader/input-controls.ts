export type ReaderCommand = 'previous' | 'next' | 'zoom-in' | 'zoom-out' | 'full-text' | 'dismiss';

// Use structural checks: EPUB events originate in a different window/realm.
function ownsKeys(target: EventTarget | null): boolean {
  const element = target as Element | null;
  return typeof element?.closest === 'function' && Boolean(element.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="textbox"], [role="combobox"]',
  ));
}

export function bindReaderKeyboard(target: EventTarget, run: (command: ReaderCommand) => boolean): () => void {
  const keydown = (raw: Event) => {
    const event = raw as KeyboardEvent;
    if ((event.target as Element|null)?.ownerDocument?.querySelector?.('dialog:modal')) return;
    if (event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || ownsKeys(event.target)) return;
    // Keep text selection shortcuts, including Shift+Arrow and Shift+PageUp/Down.
    if (event.shiftKey && event.key !== '+' && event.key !== '_') return;
    const commands: Record<string, ReaderCommand> = {
      ArrowLeft: 'previous', PageUp: 'previous', ArrowRight: 'next', PageDown: 'next',
      '-': 'zoom-out', '_': 'zoom-out', '+': 'zoom-in', '=': 'zoom-in', '0': 'full-text', Escape: 'dismiss',
    };
    const command = commands[event.key];
    if (command && run(command)) event.preventDefault();
  };
  target.addEventListener('keydown', keydown);
  return () => target.removeEventListener('keydown', keydown);
}

/** One deliberate pinch commits one semantic level, after fingers are released.
 * Deferring the commit keeps the EPUB iframe alive for the complete gesture. */
export function bindSemanticPinch(target: EventTarget, run: (command: 'zoom-in' | 'zoom-out') => void): () => void {
  let startDistance = 0;
  let ratio = 1;
  let wheelDelta = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let safariGesture = false;
  let ignoreWheelUntil = 0;
  const distance = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  const commit = () => {
    if (ratio <= .82) run('zoom-out');
    else if (ratio >= 1.22) run('zoom-in');
    ratio = 1;
  };
  const clearWheel = () => { clearTimeout(timer); timer = undefined; wheelDelta = 0; };
  const touchstart = (raw: Event) => {
    const event = raw as TouchEvent;
    if (safariGesture) { event.preventDefault(); return; }
    if (event.touches.length !== 2) { startDistance = 0; ratio = 1; return; }
    clearWheel();
    startDistance = distance(event.touches);
    ratio = 1;
    event.preventDefault();
  };
  const touchmove = (raw: Event) => {
    const event = raw as TouchEvent;
    if (!startDistance || event.touches.length !== 2) return;
    ratio = distance(event.touches) / startDistance;
    event.preventDefault();
  };
  const touchend = (raw: Event) => {
    if (startDistance && (raw as TouchEvent).touches.length < 2) {
      startDistance = 0;
      commit();
    }
  };
  const touchcancel = () => { startDistance = 0; ratio = 1; };
  const wheel = (raw: Event) => {
    const event = raw as WheelEvent;
    // Ordinary scrolling is untouched; Chromium/Firefox trackpad pinch uses ctrl+wheel.
    if (!event.ctrlKey) return;
    event.preventDefault();
    if (safariGesture || Date.now() < ignoreWheelUntil) return;
    wheelDelta += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (Math.abs(wheelDelta) >= 28) run(wheelDelta > 0 ? 'zoom-out' : 'zoom-in');
      clearWheel();
    }, 180);
  };
  const gesturestart = (event: Event) => {
    event.preventDefault();
    clearWheel();
    safariGesture = true;
    startDistance = 0;
    ratio = 1;
  };
  const gesturechange = (event: Event) => {
    event.preventDefault();
    if (safariGesture) ratio = (event as Event & { scale: number }).scale;
  };
  const gestureend = (event: Event) => {
    if (!safariGesture) return;
    event.preventDefault();
    safariGesture = false;
    ignoreWheelUntil = Date.now() + 400;
    commit();
  };
  const listeners: Array<[string, EventListener]> = [
    ['touchstart', touchstart], ['touchmove', touchmove], ['touchend', touchend], ['touchcancel', touchcancel],
    ['wheel', wheel], ['gesturestart', gesturestart], ['gesturechange', gesturechange], ['gestureend', gestureend],
  ];
  for (const [name, handler] of listeners) target.addEventListener(name, handler, { passive: false });
  return () => {
    clearWheel();
    for (const [name, handler] of listeners) target.removeEventListener(name, handler);
  };
}
