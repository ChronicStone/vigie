import { type ReactNode, useState } from "react";
import type { IssueMakeup } from "@server/api/grouping.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { issueListFn, mergeIssuesFn, splitIssueFn } from "@web/fns/issues.ts";
import { errorText, useAct, useScoped } from "@web/lib/api.ts";
import { at, count } from "@web/lib/say.ts";
import { Answer, Block, Button, Checkbox, columnsOf, Dialog, Empty, Field, Hole, Table, usePlan, type Columns } from "../kit/index.ts";
import css from "./issues.module.css";

/** One line of what an issue is made of: something it says, or an issue that was merged into it. */
type Part = { key: string; says: string; n: number; last: number; part?: string; message?: string; by?: string };
export function linesOf({ says, merged }: IssueMakeup): Part[] {
  const parts = new Map(merged.map((one) => [one.fp, one]));
  const said = says.filter(({ part }) => !parts.has(part)).map(({ part, says: stem, message, n, last }): Part => ({ key: `${part} ${stem}`, says: firstOf(message), n, last, part, message }));
  const joined = merged.map((one): Part => ({ key: one.fp, says: firstOf(one.message) || one.name, n: says.reduce((sum, { part, n }) => sum + (part === one.fp ? n : 0), 0), last: Math.max(0, ...says.filter(({ part }) => part === one.fp).map(({ last }) => last)), part: one.fp, by: one.by }));
  return [...said, ...joined].toSorted((a, b) => b.n - a.n);
}
const firstOf = (message: string) => message.trim().split("\n")[0] ?? "";

const line = columnsOf<Part>();
const SAYS: Columns<Part> = [
  line.accessor("says", { header: "Message", enableSorting: false, cell: ({ row: { original } }) => <span className={css.title}><span title={original.says}>{original.says}</span>{original.by && <small>{`merged by ${original.by}`}</small>}</span>, meta: { width: "minmax(0, 1fr)" } }),
  line.accessor("n", { header: "Errors", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "80px", align: "end" } }),
  line.accessor("last", { header: "Last", enableSorting: false, cell: (cell) => (cell.getValue() ? at(cell.getValue()) : ""), meta: { width: "76px", align: "end" } }),
];
const FEW = 5;

/** Why these errors are one issue: what each of them says. An issue that always says the same needs no list of one. */
export function Group({ makeup }: { makeup: IssueMakeup | undefined }) {
  const [all, setAll] = useState(false);
  const lines = makeup && linesOf(makeup);
  const says = usePlan("issue says", lines && lines.length > 1, false);
  if (!says) return null;
  return (
    <Block kind="message" title="What it says" meta={makeup && lines && count(Math.max(makeup.total, lines.length))} actions={lines && lines.length > FEW && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}>
      <Table label="What the errors of this issue say" fit columns={SAYS} rows={all ? lines : lines?.slice(0, FEW)} rowId={({ key }) => key} empty="" />
    </Block>
  );
}

/** Other issues that are the same problem. Theirs come into this one, and any of them can be taken out again. */
export function MergeInto({ issue, onClose }: { issue: IssuePage; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState<string>();
  const asked = useScoped(issueListFn, { view: "open", ...(q.trim() && { q: q.trim() }) });
  const merge = useAct(mergeIssuesFn);
  const toggle = (fp: string, title: string) => {
    const next = new Map(chosen);
    if (!next.delete(fp)) next.set(fp, title);
    setChosen(next);
    setError(undefined);
  };
  const save = () => (chosen.size ? merge.mutate({ into: issue.fp, fps: [...chosen.keys()] }, { onSuccess: onClose, onError: (failed) => setError(errorText(failed)) }) : setError("Choose an issue"));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} kind="issue" title="Merge into this issue" actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={merge.isPending} onClick={save}>{chosen.size > 1 ? `Merge ${chosen.size} issues` : "Merge"}</Button></>}>
      <Field label="Find an issue" icon="search" type="search" value={q} error={error} onValueChange={(next: string) => { setQ(next); setError(undefined); }} />
      <Answer of={asked} waiting={<Choices>{[0, 1, 2, 3, 4].map((i) => <Checkbox key={i} on={false} disabled onChange={() => {}}><Hole w={150 + ((i * 53) % 90)} /></Checkbox>)}</Choices>}>
        {({ rows }) => {
          const others = rows.filter(({ fp }) => fp !== issue.fp && !chosen.has(fp));
          // The same work first: it is most often there that one problem has two names.
          const near = others.toSorted((a, b) => Number(b.where === issue.work) - Number(a.where === issue.work));
          return (
            <Choices>
              {[...chosen].map(([fp, title]) => <Checkbox key={fp} on onChange={() => toggle(fp, title)}>{title}</Checkbox>)}
              {near.slice(0, 50).map(({ fp, title }) => <Checkbox key={fp} on={false} onChange={() => toggle(fp, title)}>{title}</Checkbox>)}
              {!near.length && !chosen.size && <Empty>{q.trim() ? `Nothing matches "${q.trim()}"` : "No other open issue"}</Empty>}
            </Choices>
          );
        }}
      </Answer>
    </Dialog>
  );
}

const Choices = ({ children }: { children: ReactNode }) => <div className={css.choices}>{children}</div>;

const CHOICES: Columns<Part> = [line.accessor("says", { header: "Message", meta: { width: "minmax(0, 1fr)" } }), SAYS[1]!];
/** Takes one line out. What was merged goes back as it was; a message starts an issue of its own with its next error. */
export function Split({ issue, makeup, onClose }: { issue: IssuePage; makeup: IssueMakeup; onClose: () => void }) {
  const lines = linesOf(makeup);
  const [key, setKey] = useState((lines.find(({ by }) => by) ?? lines.at(-1))?.key);
  const [error, setError] = useState<string>();
  const split = useAct(splitIssueFn);
  const one = lines.find((each) => each.key === key);
  const save = () => one && split.mutate({ fp: issue.fp, part: one.part, message: one.message }, { onSuccess: onClose, onError: (failed) => setError(errorText(failed)) });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} kind="issue" title="Take out of this issue" description={error ?? (one?.by ? "It is an issue of its own again, with its errors." : "Its next errors go into an issue of their own.")} actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={split.isPending} onClick={save}>Take out</Button></>}>
      <Table label="What to take out" fit bare columns={CHOICES} rows={lines} rowId={(each) => each.key} selected={key} onSelect={(id) => { setKey(id); setError(undefined); }} empty="" />
    </Dialog>
  );
}
