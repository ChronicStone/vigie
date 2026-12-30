// The same as cli/commands/tag.ts, to the letter: this package installs no other. A test holds it.
/** The tag of the browser part in a page: `<script id="vigie" data-options="{…}" data-src="…">`. What it holds is known by the build, and one build may be in two places. */
export type PageTag = { url?: string; key?: string; environment?: string; release?: string; origins?: string[] };

const SCRIPT = /<script((?:"[^"]*"|'[^']*'|[^"'>])*)>([\s\S]*?)<\/script>/gi;
const OURS = /\sid\s*=\s*(?:"vigie"|'vigie'|vigie(?=[\s/]|$))/;
const OPTIONS = /(\sdata-options\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/;
/** One that no browser runs. */
const IS_DATA = /\stype\s*=\s*(?:"application\/json"|'application\/json'|application\/json(?=[\s/]|$))/i;
const LETTERS: Record<string, string> = { quot: '"', "#34": '"', "#x22": '"', apos: "'", "#39": "'", "#x27": "'", lt: "<", gt: ">", amp: "&" };
const read = (written: string) => written.replace(/^(["'])([\s\S]*)\1$/, "$2").replace(/&(quot|apos|lt|gt|amp|#34|#39|#x22|#x27);/gi, (_, name: string) => LETTERS[name.toLowerCase()]!);
const write = (text: string) => `"${text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"`;

/** The same page with other options in its tag, or without the tag when `change` gives none. Everything else stays to the letter. */
export const changeTag = (html: string, change: (options: PageTag) => PageTag | undefined) =>
  html.replace(SCRIPT, (tag: string, attributes: string, held: string) => {
    const [, , written] = OURS.test(attributes) ? (OPTIONS.exec(attributes) ?? []) : [];
    if (!written) return tag;
    const options = change(JSON.parse(read(written)) as PageTag);
    if (!options) return "";
    const next = attributes.replace(OPTIONS, (_, name: string) => `${name}${write(JSON.stringify(options))}`);
    // Until a build that is for any place is given its key, its page holds what it would run as a text, and runs nothing.
    return held && options.key !== "later" && IS_DATA.test(attributes) ? `<script${next.replace(IS_DATA, "")}>${JSON.parse(held)}</script>` : tag.replace(attributes, () => next);
  });
