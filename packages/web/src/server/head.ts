/** Which letters the page is written in has to be said in its first 1,024 bytes. */
const LETTERS = /<meta\s[^>]*\bcharset\b[^>]*>/i;
const HEAD = /<head(?:\s[^>]*)?>/i;
const NONCE = /<(?:script|style|link)\s[^>]*?\bnonce=(?:"([^"]+)"|'([^']+)')/i;

/**
 * Puts the tag as early as it may be: before the first style of the page, which a script after it would wait for. With the
 * nonce that the page gives to its own.
 */
export function putIn(html: string, tag: string) {
  const [, double, single] = NONCE.exec(html) ?? [];
  const nonce = double ?? single;
  const written = nonce ? tag.replace("<script", () => `<script nonce="${nonce}"`) : tag;
  const { index, 0: before } = LETTERS.exec(html) ?? HEAD.exec(html) ?? { index: 0, 0: "" };
  const at = index + before.length;
  return html.slice(0, at) + written + html.slice(at);
}
