/** Which letters the page is written in has to be said in its first 1,024 bytes. */
const LETTERS = /<meta\s(?=[^<>]*>)[^<>]*?\bcharset\b[^<>]*>/i;
const HEAD = /<head(?:\s[^<>]*)?>/i;
const NONCE = /\snonce=(?:"([^"]+)"|'([^']+)')/gi;
const TAG = /<(?:script|style|link)\s/i;
/** The first of a tag that has one. A value may hold what looks like a tag, so what is in front of each is read once. */
function nonceOf(html: string): string | undefined {
  let [read, isIn] = [0, false];
  for (const { index, 1: double, 2: single } of html.matchAll(NONCE)) {
    const since = html.slice(read, index + 1);
    const closed = since.lastIndexOf(">");
    isIn = (isIn && closed < 0) || TAG.test(since.slice(closed + 1));
    if (isIn) return double ?? single;
    read = index;
  }
  return undefined;
}

/**
 * Puts the tag as early as it may be: before the first style of the page, which a script after it would wait for. With the
 * nonce that the page gives to its own.
 */
export function putIn(html: string, tag: string) {
  const nonce = nonceOf(html);
  const written = nonce ? tag.replace("<script", () => `<script nonce="${nonce}"`) : tag;
  const { index, 0: before } = LETTERS.exec(html) ?? HEAD.exec(html) ?? { index: 0, 0: "" };
  const at = index + before.length;
  return html.slice(0, at) + written + html.slice(at);
}
