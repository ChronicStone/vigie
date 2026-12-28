import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { CommandRun, commandRuns } from "@server/api/commands.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Bar, Block, ButtonLink, Code, columnsOf, Empty, Field, Figures, Hole, Ident, Measure, Name, Pairs, Segmented, Split, Stack, Table, Tag, Unmatched, type Asked, type Columns } from "../kit/index.ts";
import { useTyped } from "../shell/typed.ts";
import css from "./list.module.css";
import type { RunSearch } from "./search.ts";
import { endedAt } from "./words.ts";

type Commands = Awaited<ReturnType<typeof commandRuns>>;
type State = "failed" | "done";

/** Nobody queues a command: it failed or it finished. */
function CommandFigures({ data, value, onChange }: { data?: Commands; value: State; onChange: (state: State) => void }) {
  if (!data) return <Figures waiting label="Commands" value={value} figures={[{ id: "failed", label: "Failed", trend: true }, { id: "done", label: "Finished", trend: true }]} />;
  const { failed, finished, trend } = data;
  return <Figures label="Commands" value={value} onChange={(next) => onChange(next as State)} figures={[{ id: "failed", label: "Failed", value: say.count(failed), tone: failed ? "bad" : undefined, trend: trend.failed }, { id: "done", label: "Finished", value: say.count(finished), trend: trend.finished }]} />;
}
const stateOfCommands = (search: RunSearch, data?: Commands): State => (search.s === "failed" || search.s === "done" ? search.s : data?.failed ? "failed" : "done");

const said = ({ name, args }: CommandRun) => [name, args].filter(Boolean).join(" ");
const row = columnsOf<CommandRun>();
const ORDERS = [{ value: "newest", label: "Newest" }, { value: "slowest", label: "Slowest" }] as const;
const columnsFor = (today: boolean): Columns<CommandRun> => [
  row.accessor(said, { id: "command", header: "Command", enableSorting: false, cell: (cell) => <Ident as="bash">{cell.getValue()}</Ident>, meta: { width: "minmax(220px, 1fr)", phone: "minmax(140px, 1fr)", waits: "name" } }),
  row.accessor("service", { header: "Service", cell: (cell) => <span className={css.quiet}><Ident>{cell.getValue()}</Ident></span>, meta: { width: "148px", phone: false } }),
  row.accessor("took", { header: "Took", cell: (cell) => say.length(cell.getValue()), meta: { width: "88px", align: "end", phone: false } }),
  row.accessor("at", { header: "Ended", cell: (cell) => <span className={css.quiet}>{endedAt(cell.getValue())}</span>, meta: { width: today ? "98px" : "118px", align: "end", phone: "118px" } }),
];

type Props = { asked: Asked<unknown>; data?: Commands; search: RunSearch; step: (patch: RunSearch) => void; /** To go back to the queues. */ which: ReactNode; selected?: string; onFirst: (id: string | null | undefined) => void; onSelect: (id: string) => void };
function CommandList({ asked, data, search, step, which, selected, onFirst, onSelect }: Props) {
  const { q = "" } = search;
  const state = stateOfCommands(search, data);
  const by = search.by === "slowest" ? "slowest" : "newest";
  const [text, setText] = useTyped(q, "at");
  const words = q.trim().toLowerCase();
  const rows = data?.rows.filter((one) => one.failed === (state === "failed") && `${said(one)} ${one.service} ${one.error}`.toLowerCase().includes(words));
  if (by === "slowest") rows?.sort((a, b) => b.took - a.took);
  const first = rows && (rows[0]?.id ?? null);
  useEffect(() => onFirst(first), [first, onFirst]);
  const today = rows?.every(({ at }) => new Date(at).toDateString() === new Date().toDateString()) ?? true;
  const columns = useMemo(() => columnsFor(today), [today]);
  return (
    <Block list title="Commands">
      <Bar end={<Segmented label="Order" value={by as string} onChange={(next) => step({ by: next === "slowest" ? "slowest" : undefined, at: undefined })} options={ORDERS} />}>
        <Field label="Find a command, an error" hideLabel icon="search" type="search" placeholder="Find a command, an error" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
        {which}
      </Bar>
      <Table
        key={`${state} ${by}`}
        label="Commands"
        of={asked}
        columns={columns}
        rows={rows}
        rowId={(one) => one.id}
        selected={selected}
        onSelect={onSelect}
        empty={words ? <Unmatched text={q.trim()} onClear={() => setText("")} /> : <Empty kind="run">{state === "failed" ? "No command failed" : "No command finished"}</Empty>}
      />
    </Block>
  );
}

function CommandRail({ command }: { command?: CommandRun }) {
  if (!command) return (
    <>
      <Block kind="run" title={<Hole w={120} />} footer={<Hole w={92} as="control" />}><Measure /></Block>
      <Block kind="message" title="Asked"><Code lang="bash" waiting={1} /></Block>
      <Block kind="service" title="Where"><Pairs waiting={["Service", "Machine"]} /></Block>
    </>
  );
  return (
    <>
      <Block
        kind="run"
        tone={command.failed ? "bad" : undefined}
        title={<Ident>{command.name}</Ident>}
        tag={command.failed && <Tag>{command.exit && command.exit !== "0" ? `Exit ${command.exit}` : "Failed"}</Tag>}
        footer={<ButtonLink render={<Go {...toOf(command.trace ? { is: "trace", id: command.trace } : { is: "event", id: command.id })} />}>{command.trace ? "Open trace" : "Open log"}</ButtonLink>}
      >
        <Measure {...say.read(say.length(command.took))} label={`ended ${endedAt(command.at)}`} />
      </Block>
      {command.failed && command.error && <Block kind="issue" tone="bad" title="Error"><Stack>{command.error}</Stack></Block>}
      {command.args && <Block kind="message" title="Asked"><Code lang="bash">{said(command)}</Code></Block>}
      <Block kind="service" title="Where"><Pairs rows={[["Service", <Name key="service" bare of={{ is: "service", name: command.service }} />], command.host !== "" && ["Machine", command.host]]} /></Block>
    </>
  );
}

/** What ran by hand or on a deploy, in the place of the runs. */
export default function CommandsPage({ at, step, set, which, asked, data }: Pick<Props, "asked" | "data" | "step" | "which"> & { at: RunSearch; set: (patch: RunSearch) => void }) {
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<string | null>();
  const chosen = at.at ?? first ?? undefined;
  const command = data?.rows.find(({ id }) => id === chosen);
  return (
    <>
      <CommandFigures data={data} value={stateOfCommands(at, data)} onChange={(s) => step({ s, by: undefined, at: undefined })} />
      <Split label="This command" open={open && command !== undefined} onClose={() => setOpen(false)} rail={data && first === null ? null : <CommandRail key={command?.id} command={command} />}>
        <CommandList asked={asked} data={data} which={which} search={at} step={step} selected={chosen} onFirst={setFirst} onSelect={(id) => { set({ at: id }); setOpen(true); }} />
      </Split>
    </>
  );
}
