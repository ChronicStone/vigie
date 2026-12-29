/**
 * How the search bar is written, for the server that reads it and the browser that shows it. In quotes a value may have
 * spaces, and quotes of its own after a backslash: `note:"he said \"no\""`. Every other backslash is only itself. One that
 * stands before a quote is written twice: `dir:"C:\My Files\\"`.
 */
const INSIDE = String.raw`"(?:[^"\\]|\\["\\]|\\(?!["\\]))*`;
/** Typed by hand, or kept from before, the last backslash is there once: `dir:"C:\My Files\" to:"D:\b"`. So a quote closes only before a space, a sign or the end, when one does. */
const QUOTED = String.raw`${INSIDE}\\?"(?=[\s><=!:^~]|$)`;
/** One word or filter, up to the next space that is not in quotes. */
export const WORD = String.raw`(?:[^\s"]+|${QUOTED}|${INSIDE}\\?")+`;
/** The same while it is typed: quotes that are still open go to the end. */
export const TYPED = String.raw`(?:[^\s"]+|${QUOTED}|${INSIDE}\\?"|"[^"]*)+`;
/** A name with anything else in it than a name of code. */
export const NAMED = String.raw`(?!"")${QUOTED}`;

/** What is meant by a word, without the quotes that the search needs. */
export const plain = (word: string) => (/^".*"$/s.test(word) ? word.slice(1, -1).replace(/(\\+)("|$)/g, (_, slashes: string, quote: string) => "\\".repeat(quote ? slashes.length / 2 : Math.ceil(slashes.length / 2)) + quote) : word.replaceAll('"', ""));

export const quoted = (text: string) => `"${text.replace(/(\\*)("|$)/g, (_, slashes: string, quote: string) => slashes + slashes + (quote && '\\"'))}"`;
/** A value as the search asks for it. A star alone would mean any value. */
export const worded = (value: string) => (/[\s"]/.test(value) || value === "*" ? quoted(value) : value);
