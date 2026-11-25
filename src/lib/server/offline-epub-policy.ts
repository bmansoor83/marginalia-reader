import { DOMParser } from 'linkedom';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

export { EPUB_OFFLINE_POLICY_VERSION } from './epub-provenance';
// EPUB.js rewrites packaged resources to blob URLs. Do not permit a relative
// reference it cannot rewrite to fall back to the application's HTTP origin.
export const EPUB_OFFLINE_CSP = "default-src 'none'; img-src data: blob:; font-src data: blob:; style-src 'unsafe-inline' blob:; script-src 'none'; connect-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

/** References in publisher source must identify a resource inside the archive. */
export function isArchiveReference(raw: string): boolean {
  if (!raw.trim() || raw !== raw.trim() || /[\u0000-\u001f\u007f\\]/.test(raw)) return false;
  let value: string;
  try { value = decodeURIComponent(raw); } catch { return false; }
  return value === value.trim() && !/[\u0000-\u001f\u007f\\]/.test(value) && !value.startsWith('/') && !value.includes(':') && !value.startsWith('?');
}

const functions = new Set([
  'calc', 'min', 'max', 'clamp', 'var', 'env',
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark',
  'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient', 'repeating-conic-gradient',
  'translate', 'translatex', 'translatey', 'translatez', 'translate3d', 'scale', 'scalex', 'scaley', 'scalez', 'scale3d',
  'rotate', 'rotatex', 'rotatey', 'rotatez', 'rotate3d', 'skew', 'skewx', 'skewy', 'matrix', 'matrix3d', 'perspective',
  'cubic-bezier', 'steps', 'counter', 'counters', 'symbols', 'rect', 'inset', 'circle', 'ellipse', 'polygon', 'path',
  'blur', 'brightness', 'contrast', 'drop-shadow', 'grayscale', 'hue-rotate', 'invert', 'opacity', 'saturate', 'sepia',
  'format', 'tech',
]);

function cleanValue(value: string): string | null {
  // Reject escapes rather than guessing what a browser will decode. Ordinary
  // Unicode typography and quoted font names do not require CSS escapes.
  if (/[\\\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(value)) return null;
  const parsed = valueParser(value);
  let safe = true;
  parsed.walk(node => {
    if (node.type !== 'function') return;
    const name = node.value.toLowerCase();
    if (node.unclosed) { safe = false; return false; }
    if (name === 'url') {
      const parts = node.nodes.filter(part => part.type !== 'space' && part.type !== 'comment');
      if (parts.length !== 1 || !['word', 'string'].includes(parts[0].type) || (parts[0].type === 'word' && /[()'\"]/.test(parts[0].value)) || !isArchiveReference(parts[0].value)) safe = false;
      return false;
    }
    if (name === 'local') {
      if (node.nodes.some(part => !['word', 'string', 'space'].includes(part.type))) safe = false;
      return false;
    }
    // In particular, image-set() can fetch bare strings without url(). Keep the
    // understood typography/layout functions and fail closed on new URL syntax.
    if (!functions.has(name)) { safe = false; return false; }
  });
  return safe ? parsed.toString() : null;
}

export function cleanCss(css: string, inline = false): string {
  try {
    const root = postcss.parse(inline ? `reader{${css}}` : css);
    root.walkComments(comment => { comment.remove(); });
    const allowedAtRules = new Set(['media', 'supports', 'layer', 'container', 'scope', 'page', 'font-face', 'counter-style', 'keyframes', '-webkit-keyframes']);
    root.walkAtRules(rule => { if (inline || !allowedAtRules.has(rule.name.toLowerCase())) rule.remove(); });
    root.walkDecls(declaration => {
      const property = declaration.prop.toLowerCase();
      const value = cleanValue(declaration.value);
      if (/[\\]/.test(property) || ['behavior', '-moz-binding'].includes(property) || value === null) declaration.remove();
      else declaration.value = value;
    });
    if (inline) {
      const rule = root.first;
      if (root.nodes.length !== 1 || rule?.type !== 'rule') return '';
      return rule.nodes.filter(node => node.type === 'decl').map(node => node.toString()).join(';');
    }
    return root.toString();
  } catch { return ''; }
}

const removedTags = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'video', 'audio', 'source', 'track', 'portal', 'base', 'foreignobject', 'animate', 'animatecolor', 'animatemotion', 'animatetransform', 'set', 'discard']);
const referenceAttributes = new Set(['src', 'poster', 'href', 'xlink:href', 'background']);
const removedAttributes = new Set(['srcdoc', 'srcset', 'imagesrcset', 'formaction', 'autofocus', 'ping', 'action', 'manifest', 'archive', 'codebase', 'xml:base']);
const cssAttributes = new Set(['fill', 'stroke', 'filter', 'clip-path', 'mask', 'cursor', 'marker', 'marker-start', 'marker-mid', 'marker-end', 'color-profile']);

/** Sanitize in place without rebuilding prose or changing any publisher/reader IDs. */
export function sanitizeDocument(source: string): any {
  const document = new DOMParser().parseFromString(source, 'text/xml');
  for (const element of [...document.querySelectorAll('*')]) {
    const tag = (element.localName || element.tagName || '').toLowerCase().split(':').pop() || '';
    if (removedTags.has(tag) || tag === 'meta') { element.remove(); continue; }
    if (tag === 'link' && ((element.getAttribute('rel') || '').toLowerCase() !== 'stylesheet' || !isArchiveReference(element.getAttribute('href') || ''))) { element.remove(); continue; }
    if (tag === 'style') element.textContent = cleanCss(element.textContent || '');
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on') || removedAttributes.has(name)) element.removeAttribute(attribute.name);
      else if (referenceAttributes.has(name) && !isArchiveReference(attribute.value)) element.removeAttribute(attribute.name);
      else if (name === 'style') element.setAttribute(attribute.name, cleanCss(attribute.value, true));
      else if ((cssAttributes.has(name) || /url\s*\(/i.test(attribute.value)) && cleanValue(attribute.value) === null) element.removeAttribute(attribute.name);
    }
  }
  let root = document.documentElement;
  if (root && !['html', 'svg'].includes((root.localName || root.tagName).toLowerCase())) {
    const html = document.createElementNS('http://www.w3.org/1999/xhtml', 'html', {});
    document.replaceChild(html, root);
    html.appendChild(root);
    root = html;
  }
  if (root && (root.localName || root.tagName).toLowerCase() === 'html') {
    let head = document.querySelector('head');
    if (!head) head = document.createElementNS('http://www.w3.org/1999/xhtml', 'head', {});
    root.insertBefore(head, root.firstChild);
    const csp = document.createElementNS('http://www.w3.org/1999/xhtml', 'meta', {});
    csp.setAttribute('http-equiv', 'Content-Security-Policy');
    csp.setAttribute('content', EPUB_OFFLINE_CSP);
    head.insertBefore(csp, head.firstChild);
  }
  return document;
}
