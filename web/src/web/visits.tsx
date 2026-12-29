import type { VisitLine } from "@server/api/web-types.ts";
import { at, times } from "@web/lib/say.ts";
import { Amount, columnsOf, Ident, OneLine, Trail, type Columns, type TrailPart } from "../kit/index.ts";
import css from "./web.module.css";
import { factSaid, stay } from "./words.tsx";

/** How long they have been there: those who still are, until now. */
const lengthOf = ({ here, began, time, pages }: VisitLine, now: number) => (here ? Math.max(0, now - began) : (time ?? pages.reduce((sum, { ms }) => sum + (ms ?? 0), 0)));
/** How long fills a row: nine visits in ten are shorter, so that one tab left open does not flatten the others. */
export const wholeOf = (visits: readonly VisitLine[], now: number) => Math.max(60_000, visits.map((one) => lengthOf(one, now)).toSorted((a, b) => a - b)[Math.floor(visits.length * 0.9)] ?? 0);

/** The page they are still on has the time since the others. */
function partsOf(visit: VisitLine, now: number): TrailPart[] {
  const left = visit.pages.reduce((sum, { ms }) => sum + (ms ?? 0), 0);
  return visit.pages.map(({ ms, bad, done }) => ({ took: ms ?? Math.max(0, lengthOf(visit, now) - left), is: bad ? "bad" : done ? "end" : undefined }));
}
/** The same as its drawing, in words. */
const saidOf = ({ pages, more, error, done, time }: VisitLine, end: string | null) => [times(pages.length + more, "page"), time !== null && stay(time), ...new Set(pages.filter(({ bad }) => bad).map(({ page }) => `error on ${page}`)), error && !pages.some(({ bad }) => bad) && "met an error", done && end].filter(Boolean).join(", ");
/** Where it went wrong for them. The answer names their first pages only. */
const failedOn = ({ pages }: VisitLine) => { const bad = pages.find((page) => page.bad); return bad ? <Ident>{bad.page}</Ident> : "Further on"; };

/** `end`: the end of the flow that follows them. `isError`: all of them met an error, so each says where. */
interface Of { end: string | null; isError: boolean; isSeveral: boolean; whole: number; now: number }
const row = columnsOf<VisitLine>();
/** When, who and with what, over what they did. Nobody but whom the app said is signed in has a name: the others have a country. */
export const columnsFor = ({ end, isError, isSeveral, whole, now }: Of): Columns<VisitLine> => [
  row.accessor("began", {
    header: "Visit",
    cell: ({ row: { original: of } }) => (
      <OneLine
        name={<span className={css.whom}><b>{at(of.began)}</b><span>{of.who?.name ?? (of.country ? factSaid("country", of.country) : "Someone")}</span></span>}
        note={isError ? failedOn(of) : <span className={css.with}>{[of.who && of.country && factSaid("country", of.country), of.browser, isSeveral && of.service].filter(Boolean).join(", ")}</span>}
        count={<span className={css.pages}><Amount>{times(of.pages.length + of.more, "page")}</Amount></span>}
        figure={of.here ? <span className={css.here}>Here now</span> : of.time === null ? "" : <Amount>{stay(of.time)}</Amount>}
      >
        <Trail parts={partsOf(of, now)} more={of.more} whole={whole} says={saidOf(of, end)} />
      </OneLine>
    ),
    meta: { width: "minmax(0, 1fr)", waits: "drawn" },
  }),
];
