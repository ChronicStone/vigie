import type { VisitLine } from "@server/api/web-types.ts";
import { at, times } from "@web/lib/say.ts";
import { Amount, columnsOf, Ident, Read, Trail, TwoLines, type Columns, type TrailPart } from "../kit/index.ts";
import css from "./web.module.css";
import { factRead, stay } from "./words.tsx";

/** Whom the app said is signed in. Nobody else is known. */
const Who = ({ of: { who } }: { of: VisitLine }) => <span className={css.whom}>{who ? <span className={css.who}>{who.name}</span> : <span className={css.quiet}>Someone</span>}</span>;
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
/** When, who and from where, over what they did. */
export const columnsFor = ({ isSeveral, ...how }: Of & { isSeveral: boolean }): Columns<VisitLine> => [
  row.accessor("began", {
    header: "Visit",
    cell: ({ row: { original: of } }) => (
      <TwoLines
        name={<span className={css.both}><span className={css.quiet}>{at(of.began)}</span><Who of={of} />{how.isError ? <FailedOn of={of} /> : <From of={of} />}{isSeveral && <span className={css.quiet}><Read as="text">{of.service}</Read></span>}</span>}
        figure={<Amount>{lasted(of)}</Amount>}
        under={<Did of={of} {...how} />}
        aside={<span className={css.last}>{times(of.pages.length + of.more, "page")}</span>}
      />
    ),
    meta: { width: "minmax(0, 1fr)", waits: "pair" },
  }),
];
