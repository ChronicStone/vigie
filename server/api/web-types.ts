import { type ScopeInput } from "./http.ts";

/**
 * Web: who came to the sites, by visit. A visit is what one browser did on a site without a pause of 30 minutes, and it counts
 * once, at the moment it began: the sites, the hours and the countries add up to all of them. Nobody is named but whoever the
 * app said is signed in.
 */

/** Which visits one looks at. Every row of a list is one of these, for "Only this", and both screens take the same. */
export type VisitOnly = Partial<Record<VisitFact, string>> & { /** A page they saw, by its route. */ page?: string };
/** What is known of a visit. The value is what is stored: "FR", "phone", "Safari 26", "fr", "". */
export type VisitFact = "from" | "campaign" | "country" | "device" | "browser" | "system" | "language" | "release";
/** `services`: the site that is picked, or nothing for all of them. */
export type WebInput = ScopeInput & { only?: VisitOnly; /** The flow whose end is the last column. None: the one with a drop, then the most followed. */ flow?: string };

export type WebFigureName = "visits" | "views" | "signedIn" | "onePage" | "time" | "error";
export type WebFigure = {
  /** `signedIn`, `onePage`, `error`: a share from 0 to 1. `time`: ms, half of the visits stayed less. Null: nothing says it. */
  value: number | null;
  /** The same over the period before this one. Null when nothing was heard then. */
  before: number | null;
  /** Far from what it was, on the side that is bad, and more than chance would do. Only `error` can be. */
  bad: boolean;
  /** One for each step of the chart, and the same steps of the period before. `line` ends at the last whole step for what is counted. */
  line: (number | null)[];
  beforeLine: (number | null)[];
};
export type WebRow = {
  /** What to give back in `only`. "" for whoever typed the address or had it saved. */
  value: string;
  visits: number;
  /** Of the visits of this row, those that came to the end of the flow. Null when no flow follows a visit. */
  done: number | null;
};
/** `others`: how many values are not in `rows`, together. */
export type WebRows = { /** 50 at most, the most visited first. */ rows: WebRow[]; others: { count: number; visits: number; done: number | null } | null };
export type WebPageRow = {
  page: string; service: string;
  /** Those that saw it, arrived on it, or left from it: as the list says. */
  visits: number;
  /** How many times it was opened, in those visits. */
  views: number;
  /** Of these, those that saw no other page. Null when only a part of the loads is heard. */
  onePage: number | null;
  /** On this page, in ms: half stayed less. */
  time: number | null;
  /** Of these, the share that met an error on it. */
  error: number;
  /** Far more than on this page before. */
  bad: boolean;
};
export type WebOverview = {
  /** The sites that send pages, the most visited first: for the picker. More than one: rows name theirs. */
  sites: string[];
  /** The last page that was ever seen. Null: nothing was connected. For a period without a visit. */
  last: { at: number; page: string; service: string } | null;
  /** Visits that were heard in the last five minutes. */
  here: number;
  /** The share of the loads that is heard, when it is not all of them: "1 load in 5". Then `onePage` and `time` are null, and so is `flow`. */
  sample: number | null;
  /** Every visit seems to come from one address: a proxy in front of Vigie is not on VIGIE_TRUSTED_PROXIES. */
  isOneAddress: boolean;
  /** Views of robots that say their name. They are in none of the figures. */
  bots: number;
  start: number; step: number;
  figures: Record<WebFigureName, WebFigure>;
  /** `more`: pages that are not in the list. */
  pages: Record<"seen" | "arrived" | "left", { rows: WebPageRow[]; more: number }>;
  /** The flow that follows a visit, whose end is `done` everywhere. Null: none is written. */
  flow: { id: string; title: string; /** The name of its last step: "Paid". */ end: string; clock: { start: number; step: number }; steps: { name: string; label: string; /** What it is on: "route:orders.pay". */ key: string; reached: number; /** How many of those that began at each moment came to it, from `clock`. */ passed: number[]; /** Of those at the step before. Null for the first. */ share: number | null; drop: boolean }[]; /** The label of the step where it drops. */ drop: string | null } | null;
  /** Why `flow` is null, though one is written: "The steps of this flow are being gathered: 12 of 30 days." Null: nothing to say. */
  unread: string | null;
  /** The others that follow a visit, to choose from. */
  flows: { id: string; title: string }[];
  from: WebRows; campaign: WebRows; country: WebRows; device: WebRows; browser: WebRows;
};

export type VisitWhich = "error" | "done" | "here";
export type VisitsInput = WebInput & { which?: VisitWhich; /** A page, a person or a button. */ q?: string; /** `next` of the answer before. */ after?: string };
export type VisitLine = {
  /** Of the visit and of the site: one that went on two sites is a line for each, and opens as one. */
  id: string;
  service: string;
  began: number;
  /** Whom the app said is signed in. Null: someone. */
  who: { id: string; name: string } | null;
  /** "" when it is not known, or not yet: they are on their first page. */
  country: string; browser: string;
  /** "" when they typed it or had it saved. Null while they are still on their first page. */
  from: string | null;
  /** The first ones, in order: 40 at most. `more`: those after them. */
  pages: { page: string; /** Null while they are on it. */ ms: number | null; /** An error was met on it. */ bad: boolean; /** The flow ended here. */ done: boolean }[];
  more: number;
  time: number | null;
  error: boolean;
  done: boolean;
  /** Heard in the last five minutes. */
  here: boolean;
};
export type VisitList = {
  sites: string[];
  last: WebOverview["last"];
  here: number;
  sample: number | null;
  isOneAddress: boolean;
  /** Of the period and of what is searched, whichever filter is on. `done` is null when no flow follows a visit. */
  counts: { all: number; error: number; done: number | null };
  /** "Paid" */
  end: string | null;
  rows: VisitLine[];
  next: string | null;
};

export type VisitDid = {
  /** Since the visit began, in ms. */
  at: number;
  /** `pressed`: a button or a link, and what it called. `called`: the page did by itself, said when it failed. `failed`: an error of the page. */
  kind: "pressed" | "called" | "failed";
  /** "Add to basket", or the title of the issue. "" for `called`. */
  says: string;
  call: { method: string; route: string; /** 0: nobody answered. */ status: number; ms: number; failed: boolean } | null;
  trace: string | null;
  issue: string | null;
};
export type OneVisit = {
  id: string;
  who: VisitLine["who"];
  /** The label of the step of the flow that failed for them: "Paid". Else null, and `error` says whether something did. */
  failedAt: string | null;
  error: boolean; done: boolean; here: boolean;
  from: string | null; campaign: string; device: string; browser: string; system: string; country: string; language: string; release: string;
  began: number;
  /** When it was closed, since it began. Null while they are here. */
  closed: number | null;
  /** The first issue they met. */
  issue: string | null;
  pages: { page: string; service: string; at: number; ms: number | null; bad: boolean; trace: string | null; issue: string | null; did: VisitDid[] }[];
  /** Pages beyond the first 200. */
  more: number;
};
