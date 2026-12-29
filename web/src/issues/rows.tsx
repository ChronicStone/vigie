import { createContext, use, type ReactNode } from "react";
import type { IssueRow } from "@server/api/issues.ts";
import { updateIssueFn } from "@web/fns/reliability.ts";
import { useAct } from "@web/lib/api.ts";
import { count, noun, seen, times } from "@web/lib/say.ts";
import { Amount, Avatar, Button, ButtonLink, Icon, type Columns, columnsOf, MiniBars, Tag } from "../kit/index.ts";
import { useShellData } from "../shell/data.ts";
import { IssueLine } from "../shell/issue-line.tsx";
import { refused } from "../shell/refused.ts";
import css from "./issues.module.css";
import { PriorityHead, PriorityMark, RANK } from "./priority.tsx";

/** `twin`: another row has the same title in the same place. Only their services tell them apart. */
export type Row = IssueRow & { twin: boolean };
export function withTwins(rows: readonly IssueRow[]): Row[] {
  const same = Map.groupBy(rows, ({ title, where }) => `${title}\n${where}`);
  return rows.map((one) => ({ ...one, twin: new Set(same.get(`${one.title}\n${one.where}`)!.map(({ service }) => service)).size > 1 }));
}

/** Who is on it: the fix that waits or the agent at work, else the person it was given to. */
function Fix({ of: { agent, assignee } }: { of: Row }) {
  if (agent) return <Tag tone={agent.bad ? "bad" : "quiet"} kind={agent.pull ? "branch" : "agent"}>{agent.pull ? `PR #${agent.pull}` : agent.isOpen ? "Agent running" : agent.word}</Tag>;
  if (assignee) return <span className={css.who}><Avatar name={assignee} />{assignee}</span>;
  return <span className={css.muted}>Unassigned</span>;
}
/** The one thing to do about the row you are on: read the fix that waits, or take it. */
function Act({ of: { fp, agent, assignee, group } }: { of: Row }) {
  const me = useShellData().data?.me.name;
  const take = useAct(updateIssueFn);
  const may = use(MayChange);
  const act = agent?.pull && !agent.isOpen && group ? <ButtonLink kind="primary" render={<a href={agent.url} target="_blank" rel="noreferrer" />}>{`Review PR #${agent.pull}`}</ButtonLink> : may && me && group && !assignee && !agent?.isOpen ? <Button kind="primary" working={take.isPending} onClick={() => take.mutate({ fps: [fp], assignee: me }, { onError: refused })}>Take it</Button> : null;
  return <span className={css.act}>{act && <span className={css.take} data-going={take.isPending || undefined} onClick={(event) => event.stopPropagation()}>{act}</span>}<Icon name="chevron" size={14} /></span>;
}

/** What it holds up now, in the red. Else how many people it hit. */
function Hit({ of: { where, customers } }: { of: Row }) {
  const held = use(Held).get(where);
  if (held) return <Amount bad>{`${count(held, "short")} waiting`}</Amount>;
  return customers > 0 ? times(customers, "customer") : <span className={css.muted}>{"\u2013"}</span>;
}
/** How much waits behind each job that stands still. */
export const Held = createContext<ReadonlyMap<string, number>>(new Map());

/** The columns stand outside the page, which alone knows who reads it. */
export const MayChange = createContext(false);

const row = columnsOf<Row>();
/** What nobody met today steps back: its words are grey, its squares too. */
const Rest = ({ of, children }: { of: Row; children: ReactNode }) => (of.group === "quiet" ? <span className={css.rest}>{children}</span> : children);
export const COLUMNS: Columns<Row> = [
  row.accessor("title", { id: "title", header: "Issue", cell: ({ row: { original } }) => <Rest of={original}><IssueLine bare of={original} twin={original.twin} under={original.group === "new" ? "New" : undefined} /></Rest>, meta: { width: "minmax(280px, 1fr)", waits: "pair" } }),
  row.accessor((one) => (one.priority ? RANK[one.priority] : 0), { id: "priority", header: ({ column }) => <PriorityHead sorted={column.getIsSorted() !== false} />, sortDescFirst: true, cell: ({ row: { original } }) => original.priority && <PriorityMark priority={original.priority} />, meta: { width: "44px", phone: false } }),
  row.accessor("customers", { id: "customers", header: "Impact", sortDescFirst: true, cell: ({ row: { original } }) => <Rest of={original}><Hit of={original} /></Rest>, meta: { width: "128px", phone: false } }),
  row.accessor((one) => one.agent?.word ?? one.assignee ?? "", { id: "fix", header: "Fix", cell: ({ row: { original } }) => <Fix of={original} />, meta: { width: "152px", phone: false, waits: "word" } }),
  row.accessor((one) => one.trend.join(), { id: "trend", header: "30 days", enableSorting: false, cell: ({ row: { original } }) => <MiniBars counts height={36} values={original.trend} quiet={original.group === "quiet"} />, meta: { width: "174px", phone: false, waits: "bar" } }),
  row.accessor("n", { id: "n", header: "Errors", sortDescFirst: true, cell: ({ row: { original } }) => <Rest of={original}><b>{count(original.n, "short")}</b></Rest>, meta: { width: "72px", align: "end" } }),
  row.accessor("last", { id: "last", header: "Last seen", sortDescFirst: true, cell: ({ getValue }) => <span className={css.quiet}>{seen(getValue())}</span>, meta: { width: "100px", align: "end" } }),
  row.display({ id: "act", header: "", cell: ({ row: { original } }) => <Act of={original} />, meta: { width: "164px", align: "end", phone: false, spare: true, waits: "nothing" } }),
];
/** On a phone a row is all of it: what broke and where, when and how often, then who is on it beside its month. */
function Small({ of }: { of: Row }) {
  return (
    <span className={css.small}>
      <span className={css.said}><Rest of={of}><IssueLine bare of={of} twin={of.twin} under={of.group === "new" ? "New" : undefined} /></Rest><span className={css.when}>{seen(of.last)}<span><b>{count(of.n, "short")}</b> {noun(of.n, "event")}</span></span></span>
      <span className={css.on}><Fix of={of} /><MiniBars counts height={20} values={of.trend} quiet={of.group === "quiet"} /></span>
    </span>
  );
}
export const SMALL: Columns<Row> = [row.accessor("title", { id: "title", header: "Issue", cell: ({ row: { original } }) => <Small of={original} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];
