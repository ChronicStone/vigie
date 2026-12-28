import { createContext, use } from "react";
import type { IssueRow } from "@server/api/issues.ts";
import { updateIssueFn } from "@web/fns/reliability.ts";
import { useAct } from "@web/lib/api.ts";
import { ago, count, times } from "@web/lib/say.ts";
import { Avatar, Button, type Columns, columnsOf, MiniBars, Tag } from "../kit/index.ts";
import { useShellData } from "../shell/data.ts";
import { IssueLine, Seen } from "../shell/issue-line.tsx";
import { refused } from "../shell/refused.ts";
import css from "./issues.module.css";
import { PriorityHead, PriorityMark, RANK } from "./priority.tsx";

/** `twin`: another row has the same title in the same place. Only their services tell them apart. */
export type Row = IssueRow & { twin: boolean };
export function withTwins(rows: readonly IssueRow[]): Row[] {
  const seen = Map.groupBy(rows, ({ title, where }) => `${title}\n${where}`);
  return rows.map((one) => ({ ...one, twin: new Set(seen.get(`${one.title}\n${one.where}`)!.map(({ service }) => service)).size > 1 }));
}

/** Who is on it: the agent and what came of it, else the person it was given to. Nobody: the row you are on offers it. */
function Fix({ of: { fp, agent, assignee, group } }: { of: Row }) {
  if (agent?.pull) return <a href={agent.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}><Tag tone="quiet">{`${agent.word} #${agent.pull}`}</Tag></a>;
  if (agent) return <Tag tone={agent.bad ? "bad" : "quiet"}>{agent.word}</Tag>;
  if (assignee) return <span className={css.who}><Avatar name={assignee} />{assignee}</span>;
  return group && <Take fp={fp} />;
}
function Take({ fp }: { fp: string }) {
  const me = useShellData().data?.me.name;
  const take = useAct(updateIssueFn);
  if (!me || !use(MayChange)) return null;
  return <span className={css.take} data-going={take.isPending || undefined} onClick={(event) => event.stopPropagation()}><Button working={take.isPending} onClick={() => take.mutate({ fps: [fp], assignee: me }, { onError: refused })}>Take</Button></span>;
}
/** The columns stand outside the page, which alone knows who reads it. */
export const MayChange = createContext(false);

const row = columnsOf<Row>();
export const COLUMNS: Columns<Row> = [
  row.accessor("title", { id: "title", header: "Issue", cell: ({ row: { original } }) => <IssueLine of={original} twin={original.twin} under={original.group === "new" ? "New" : undefined} />, meta: { width: "minmax(260px, 1fr)", phone: "minmax(0, 1fr)", waits: "pair" } }),
  row.accessor((one) => (one.priority ? RANK[one.priority] : 0), { id: "priority", header: ({ column }) => <PriorityHead sorted={column.getIsSorted() !== false} />, sortDescFirst: true, cell: ({ row: { original } }) => original.priority && <PriorityMark priority={original.priority} />, meta: { width: "44px", phone: false } }),
  row.accessor("customers", { id: "customers", header: "Impact", sortDescFirst: true, cell: ({ getValue }) => getValue() > 0 && times(getValue(), "customer"), meta: { width: "136px", phone: false } }),
  row.accessor((one) => one.agent?.word ?? one.assignee ?? "", { id: "fix", header: "Fix", cell: ({ row: { original } }) => <Fix of={original} />, meta: { width: "164px", phone: false, waits: "word" } }),
  row.accessor((one) => one.trend.join(), { id: "trend", header: "Trend", enableSorting: false, cell: ({ row: { original } }) => original.n > 0 && <MiniBars values={original.trend} bad={original.state !== null} />, meta: { width: "108px", phone: false, waits: "bar" } }),
  row.accessor("n", { id: "n", header: "Errors", sortDescFirst: true, cell: ({ getValue }) => getValue() > 0 && count(getValue()), meta: { width: "92px", align: "end" } }),
  row.accessor("last", { id: "last", header: "Last seen", sortDescFirst: true, cell: ({ getValue }) => <span className={css.quiet}>{ago(getValue())}</span>, meta: { width: "124px", align: "end" } }),
];
/** On a phone: how many over when, as on Home, and the title has the room. */
export const SMALL: Columns<Row> = [COLUMNS[0]!, row.accessor("last", { id: "last", header: "Last seen", sortDescFirst: true, cell: ({ row: { original: { last, n } } }) => <Seen last={last} n={n} />, meta: { width: "112px", align: "end" } })];
