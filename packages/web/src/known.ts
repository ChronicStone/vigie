/**
 * What may be said of an address. A part of it is said when the code of the app writes that word in a path, and the build
 * reads which those are. Any other part came from someone or is about someone, whatever it looks like, and is never said.
 * For the page and for the server that makes it.
 */
const WORDS = Symbol.for("vigie.words");
export const words = ((globalThis as { [WORDS]?: Set<string> })[WORDS] ??= new Set());
/** What the frameworks themselves write in an address. */
const FIXED = /^(?:v\d|api|graphql|trpc|_serverFn|_server|_next|_nuxt|_app|_ipx|image|assets|static|media|immutable|_payload\.json|__data\.json)$/;
export const isKnown = (word: string) => FIXED.test(word) || words.has(word);

/** `/orders/7781/lines` is `/orders/:id/lines`. `nameOf`: what the router calls this part. */
export const shapeOf = (path: string, nameOf?: (part: string) => string | undefined) =>
  path
    .split("/")
    .map((part) => {
      if (!part) return part;
      const name = nameOf?.(part);
      if (name) return `:${name}`;
      try {
        part = decodeURIComponent(part);
      } catch {}
      return isKnown(part) ? part : ":id";
    })
    .join("/");

/** `addresses: "public"`: the addresses of the site are nobody's, and an address that a route takes whole is said. */
const PUBLIC = Symbol.for("vigie.public");
const shared = globalThis as { [PUBLIC]?: boolean };
export const makePublic = () => void (shared[PUBLIC] = true);
/** The end of a route that takes every address below it, as each router writes it: `/:slug(.*)*`, `/*`, `/$`, `/[...slug]`. */
const TAKES_ALL = /(?:[*+]|\(\.[*+]\)|\/\$|\/\*\w+|\.{3}[^/]+\])$/;
/** What a page is called: its route, or its own path when one route takes a whole public site. An address of someone in it stays hidden. */
export const pageAt = (route: string, path: string) =>
  shared[PUBLIC] && TAKES_ALL.test(route)
    ? bare(path).split("/").map((part) => (/@|%40/.test(part) ? ":id" : part)).join("/").replace(/\/+$/, "") || "/"
    : route;

/** A file of code. Its name is one of the app's, and Vigie finds its source map by it. */
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;
const bare = (path: string) => path.replace(/[?#].*$/, "");
const placed = (path: string) => (CODE.test(bare(path)) ? bare(path) : shapeOf(bare(path)));

/** A text without what was in its addresses, and without e-mails. */
export const cleaned = (text: string) =>
  text
    .replace(/[^\s"'`(<=:/]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/gi, ":email")
    .replace(/(^|[\s"'`(=[])([a-z]+:\/\/[^\s/?#"'`)<>]+)?(\/[^\s"'`)<>]*?)([.,;:!]*)(?=$|[\s"'`)<>])/gi, (_, before: string, site = "", path: string, end: string) => `${before}${site}${placed(path)}${end}`)
    .replace(/([a-z]+:\/\/[^\s/?#"'`)<>]+)#[^\s"')<>]*/gi, "$1")
    .replace(/\?[^\s"'):]*|#[^\s"')]*=[^\s"')]*/g, "");

/** A stack repeats the message, and names the page itself for a script that is written in it. A folder of Next has brackets in its name. */
export const cleanedStack = (stack: string, message: string) =>
  stack.replace(message, () => cleaned(message)).replace(/(https?:\/\/[^\s/?#:)]+(?::\d+(?=\/))?)(\S*?)((?::\d+){0,2})(?=[),]*(?:\s|$))/g, (_, site: string, path: string, at: string) => `${site}${placed(path)}${at}`);
