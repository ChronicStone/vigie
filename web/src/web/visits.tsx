import type { VisitLine } from "@server/api/web-types.ts";
import { at, times } from "@web/lib/say.ts";
import { Amount, columnsOf, Ident, Trail, type Columns, type TrailPart } from "../kit/index.ts";
import css from "./web.module.css";
import { factRead, stay } from "./words.tsx";

/** Whom the app said is signed in. Nobody else is known. */
const Who = ({ of: { who } }: { of: VisitLine }) => (who ? <b className={css.who}>{who.name}</b> : <span className={css.quiet}>Someone</span>);
const From = ({ of: { from } }: { of: VisitLine }) => <span className={css.from}>{from === null ? "" : factRead("from", from)}</span>;
const lasted = ({ here, time }: VisitLine) => (here ? "Here now" : time === null ? "" : stay(time));

const partOf = ({ ms, bad, done }: VisitLine["pages"][number]): TrailPart => ({ took: ms, is: bad ? "bad" : done ? "end" : undefined });
/** The same as its drawing, in words. */
const saidOf = ({ pages, more, error, time }: VisitLine) => [times(pages.length + more, "page"), time !== null && stay(time), ...new Set(pages.filter(({ bad }) => bad).map(({ page }) => `error on ${page}`)), error && !pages.some(({ bad }) => bad) && "met an error"].filter(Boolean).join(", ");
const Did = ({ of, end, isError }: { of: VisitLine } & Of) => <Trail parts={of.pages.map(partOf)} more={of.more} says={saidOf(of)} after={of.done && end ? { says: end } : of.error && !isError ? { says: "Error", bad: true } : undefined} />;
/** Where it went wrong for them. The answer names their first pages only. */
const FailedOn = ({ of: { pages } }: { of: VisitLine }) => <span className={css.from}>{((bad) => (bad ? <Ident>{bad.page}</Ident> : "Further on"))(pages.find(({ bad }) => bad))}</span>;

/** `end`: the end of the flow that follows them. `isError`: all of them met an error, so each says where. */
interface Of { end: string | null; isError: boolean }
const row = columnsOf<VisitLine>();
/** One line for each visit. */
export const columnsFor = ({ isSeveral, ...how }: Of & { isSeveral: boolean }): Columns<VisitLine> => [
  row.accessor("began", { header: "Began", enableSorting: false, cell: (cell) => <span className={css.quiet}>{at(cell.getValue())}</span>, meta: { width: "80px", waits: "figure" } }),
  row.accessor("who", { header: "Who", enableSorting: false, cell: ({ row: { original } }) => <Who of={original} />, meta: { width: "minmax(148px, 0.8fr)", waits: "name" } }),
  row.accessor("from", { header: "Came from", enableSorting: false, cell: ({ row: { original } }) => <From of={original} />, meta: { width: "minmax(150px, 0.6fr)", phone: false } }),
  ...(isSeveral ? [row.accessor("service", { header: "Site", enableSorting: false, meta: { width: "minmax(90px, 0.4fr)", phone: false, roomy: true } })] : []),
  row.accessor("pages", { header: "What they did", enableSorting: false, cell: ({ row: { original } }) => <Did of={original} {...how} />, meta: { width: "minmax(134px, 1.6fr)", waits: "bar" } }),
  ...(how.isError ? [row.display({ id: "failed", header: "Failed on", cell: ({ row: { original } }) => <FailedOn of={original} />, meta: { width: "minmax(146px, 0.6fr)" } })] : []),
  row.accessor("time", { header: "Time there", enableSorting: false, cell: ({ row: { original } }) => lasted(original), meta: { width: "110px", align: "end" } }),
];
/** The same on a phone: who and from where over what they did, and when over how long. */
export const twoFor = (how: Of): Columns<VisitLine> => [
  row.accessor("who", { header: "Who", enableSorting: false, cell: ({ row: { original } }) => <span className={css.both}><Who of={original} />{how.isError ? <FailedOn of={original} /> : <From of={original} />}</span>, meta: { width: "minmax(0, 1fr)" } }),
  row.accessor("began", { header: "Began", enableSorting: false, cell: (cell) => <span className={css.quiet}>{at(cell.getValue())}</span>, meta: { width: "84px", align: "end" } }),
  row.accessor("pages", { header: "What they did", enableSorting: false, cell: ({ row: { original } }) => <span className={css.both}><Did of={original} {...how} /><span className={css.last}><Amount>{lasted(original)}</Amount></span></span>, meta: { phone: "under", waits: "bar" } }),
];
