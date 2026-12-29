import type { Result, SessionRow } from "@server/api/triggers.ts";
import { span } from "@web/lib/format.ts";
import { at } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { columnsOf, State, type Columns } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import css from "./triggers.module.css";

const row = columnsOf<SessionRow>();
export const pageOf = ({ about: { kind, id } }: SessionRow) => toOf({ is: kind === "issue" ? "issue" : "alert", id }).to;
export const quiet = (text: string) => <span className={css.quiet} title={text}>{text}</span>;

/** What is under way is new, and what came out of it stands. */
const toneOf = ({ word, bad }: Result) => (bad ? "bad" : word === "Working" ? "new" : word === "Fix ready" || word === "Fixed" ? "good" : word === "Needs you" ? "warn" : "quiet");
function Outcome({ of }: { of: Result }) {
  const { word, pull, url, release } = of;
  return (
    <span className={css.result} data-lit={toneOf(of) !== "quiet" || undefined} onClick={(event) => (event.target as HTMLElement).closest("a") && event.stopPropagation()}>
      <State tone={toneOf(of)}>{word}</State>
      {release ? <Go {...toOf({ is: "release", name: release })}>{shortRelease(release)}</Go> : pull && <a href={url} target="_blank" rel="noreferrer">{`#${pull}`}</a>}
    </span>
  );
}

/** What agents did. `of`: of one trigger, which has no need to be named. */
export const sessionColumns = (of: "all" | "one"): Columns<SessionRow> => [
  row.accessor((one) => one.about.title, { id: "issue", header: "Issue", cell: ({ getValue }) => <span title={getValue()}>{getValue()}</span>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)" } }),
  row.accessor((one) => one.result.word, { id: "result", header: "Result", cell: ({ row: { original } }) => <Outcome of={original.result} />, meta: { width: "168px", phone: "136px" } }),
  ...(of === "one" ? [] : [row.accessor((one) => one.trigger ?? "By hand", { id: "trigger", header: "Trigger", cell: ({ getValue }) => quiet(getValue()), meta: { width: "minmax(124px, 160px)", phone: false } })]),
  row.accessor("took", { header: "Took", cell: ({ getValue }) => quiet(getValue() === null ? "" : span(Math.max(60_000, getValue()!))), meta: { width: "88px", align: "end", phone: false } }),
  row.accessor("at", { header: "Started", cell: ({ getValue }) => quiet(at(getValue())), meta: { width: "112px", align: "end", phone: false } }),
];
