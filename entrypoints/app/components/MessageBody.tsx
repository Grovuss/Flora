import { createElement, type ReactNode } from 'react';
import { Mentions } from './Mentions';

/** Roblox system messages arrive as HTML; player messages are plain text. */
const looksLikeHtml = (s: string) => /<\/?(p|br|b|div|a|ul|li|strong|em|i|span)\b[^>]*>/i.test(s);

/** Tags kept from message HTML. Everything else is unwrapped to its text. */
const KEEP = new Set([
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'a',
  'ul',
  'ol',
  'li',
  'div',
  'span',
  'code',
]);
const BLOCK = new Set(['p', 'div', 'ul', 'ol', 'li']);
/** Never shown at all, not even their text. */
const DROP = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'img',
  'svg',
  'form',
  'input',
  'button',
  'head',
]);

function safeHref(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, 'https://www.roblox.com');
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** The previous sibling that isn't blank text. */
function prevNode(n: Node): Node | null {
  let p = n.previousSibling;
  while (p && p.nodeType === Node.TEXT_NODE && !p.textContent?.trim()) p = p.previousSibling;
  return p;
}

const isBlock = (n: Node | null) =>
  !!n && n.nodeType === Node.ELEMENT_NODE && BLOCK.has((n as Element).tagName.toLowerCase());

/**
 * Turns parsed HTML into React elements with only plain formatting kept: no
 * styles, classes, scripts or images, and links limited to http(s). Inline
 * styles are dropped so light-themed email markup fits Flora's dark theme;
 * a styled box (like Roblox's grey "Note") becomes a quiet callout instead.
 */
function toReact(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (DROP.has(tag)) return null;
  // <br> right after a paragraph is just email spacing; the paragraph gap already covers it.
  if (tag === 'br' && (isBlock(prevNode(el)) || !prevNode(el))) return null;
  const kids = [...el.childNodes].map((c, i) => toReact(c, i));
  if (!KEEP.has(tag)) return <span key={key}>{kids}</span>;
  if (tag === 'br') return <br key={key} />;
  if (tag === 'a') {
    const href = safeHref(el.getAttribute('href'));
    return href ? (
      <a key={key} href={href} target="_blank" rel="noreferrer">
        {kids}
      </a>
    ) : (
      <span key={key}>{kids}</span>
    );
  }
  if (tag === 'div' && el.getAttribute('style')) {
    return (
      <div key={key} className="message-note">
        {kids}
      </div>
    );
  }
  return createElement(tag, { key }, ...kids);
}

/** A message's body: sanitized HTML for Roblox's messages, text with @mentions otherwise. */
export function MessageBody({ body }: { body: string }) {
  if (!looksLikeHtml(body)) {
    return (
      <div className="message-body">
        <Mentions text={body} />
      </div>
    );
  }
  const doc = new DOMParser().parseFromString(body, 'text/html');
  return <div className="message-body is-html">{[...doc.body.childNodes].map((c, i) => toReact(c, i))}</div>;
}

/** One line of plain text for the inbox list, tags and entities removed. */
export function messageSnippet(body: string, max = 120): string {
  const text = looksLikeHtml(body)
    ? (new DOMParser().parseFromString(body.replace(/<br\s*\/?>/gi, ' '), 'text/html').body.textContent ?? '')
    : body;
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}
