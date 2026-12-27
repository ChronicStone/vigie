/** Each can be left out on its own: `vigie({ off: ["clicks"] })`. */
export type Part = "views" | "vitals" | "errors" | "calls" | "clicks" | "assets";
/**
 * `signal`: on, and off for whoever asked not to be tracked, by Do Not Track or Global Privacy Control.
 * `ask`: nothing leaves before `vigie.consent(true)`.
 * `always`: whatever the browser says.
 */
export type Consent = "signal" | "ask" | "always";

/** What the browser part is told. Everyone can read it in the page. */
export type PageOptions = {
  service: string;
  /** Where Vigie is. */
  url: string;
  /** A browser key: it only sends, and only from the sites on its list. A Vigie on your machine needs none. */
  key?: string;
  release?: string;
  environment?: string;
  /**
   * Other sites whose calls carry the trace. Their CORS must allow the header `traceparent`. While the page loads, a call that
   * the browser sends without asking them first goes without it: the header would make it ask, and the page wait.
   */
  origins?: string[];
  /**
   * Calls to the site itself that are said only when they fail: what a path begins with, `/data/`, or what it ends with,
   * `*.json`. For files that the app fetches by itself. Those that Nuxt and Next.js load ahead of a click are already.
   */
  quiet?: string[];
  consent?: Consent;
  off?: Part[];
  /**
   * False: the text of a button, its `aria-label` and its `title` are never read. Only `data-vigie` names it, and without
   * one it is said by its place on the page. For an app whose buttons show people.
   */
  texts?: boolean;
  /**
   * `words`: of an address, only what the code of the app writes. `public`: a page under a route that takes every address,
   * such as `/:slug(.*)*`, is said by its path. For a site that anyone may read.
   */
  addresses?: "words" | "public";
  /** The share of visits that send their views and calls, from 0 to 1. Problems are always sent. */
  sample?: number;
  /** Words that may be said of an address, beside those that the code of the app writes in one: of an API whose client is a package. */
  words?: string[];
  /** Which build this is, so that Vigie finds its source maps. */
  build?: string;
  /** Where Vite says which line of a file someone wrote. Only while one writes the app. */
  written?: string;
};
