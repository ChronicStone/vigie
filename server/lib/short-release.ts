/** A whole commit, alone or behind a number: `2.4.0-9f3c…`. Twelve figures in a row are a date, and stay one. */
const COMMIT = /(?<![\da-z])(?:[\da-f]{40}|[\da-f]{64}|(?=\d*[a-f])(?=[a-f]*\d)[\da-f]{12,})(?![\da-z])/gi;
/**
 * A release as it is said, everywhere: a commit is known by its first seven letters, a number is a number.
 * An address, a copy and a question to the store have the whole of it.
 */
export const shortRelease = (version: string) => version.replace(COMMIT, (commit) => commit.slice(0, 7));
