import { useState } from "react";
import type { AskedJob } from "@server/api/agents-page.ts";
import type { sessionsOf, Step } from "@server/api/triggers.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { approvalPageFn } from "@web/fns/settings.ts";
import { stopSessionFn } from "@web/fns/triggers.ts";
import { useAct, useFn } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { ago, at as when, clock, count, length } from "@web/lib/say.ts";
import { Block, Button, ButtonLink, Code, columnsOf, Ident, Line, Lines, Name, Named, Pad, Shares, State, Table, Tag, Within, type Columns, type Kind } from "../kit/index.ts";
import { refused } from "../shell/refused.ts";

type Sessions = ReturnType<typeof sessionsOf>;
type One = NonNullable<Sessions["session"]>;

const LANGS: Record<string, "ts" | "sql" | "json" | "bash"> = { ts: "ts", tsx: "ts", js: "ts", jsx: "ts", mjs: "ts", vue: "ts", sql: "sql", json: "json", sh: "bash" };
/** The pieces of a diff, each with the number of its first line. */
function hunksOf(diff: string) {
  const all = diff.split(/^(?=@@ )/m).filter((part) => part.trim());
  return all.map((part) => {
    const [head = "", ...rest] = part.split("\n");
    return head.startsWith("@@") ? { from: Number(/\+(\d+)/.exec(head)?.[1]) || undefined, text: rest.join("\n") } : { from: undefined, text: part.split("\n").filter((line) => !/^(---|\+\+\+|diff |index )/.test(line)).join("\n") };
  });
}
/** What it changed, in the file it changed most. */
export function Changes({ agent, fix: { file, diff, pull, url } }: { agent: string; fix: NonNullable<One["fix"]> }) {
  return (
    <Block kind="agent" title="Changes" tag={<Tag tone="quiet">{agent}</Tag>} meta={file && <Ident>{file}</Ident>} actions={url && <ButtonLink render={<a href={url} target="_blank" rel="noreferrer" />}>{`#${pull}`}</ButtonLink>}>
      {hunksOf(diff).map(({ from, text }) => <Code key={`${from} ${text}`} lang={LANGS[file?.split(".").at(-1) ?? ""] ?? "text"} diff from={from}>{text}</Code>)}
    </Block>
  );
}

const job = columnsOf<AskedJob>();
const JOBS: Columns<AskedJob> = [
  job.accessor((one) => one.about || one.id, { id: "job", header: "Job", enableSorting: false, cell: ({ row: { original: { id, about } } }) => <Name of={{ is: "run", id, name: about || undefined }} plain bare />, meta: { width: "minmax(120px, 1fr)" } }),
  job.accessor("customer", { header: "Customer", enableSorting: false, meta: { width: "minmax(120px, 2fr)" } }),
  job.accessor("at", { header: "Stopped", enableSorting: false, cell: ({ getValue }) => when(getValue()), meta: { width: "92px", align: "end" } }),
];
/** Who may not know their names, and an app that sends none. */
const UNNAMED = JOBS.filter(({ header }) => header !== "Customer");
const MOST = 3;
type Request = Sessions["asks"][number];
/** What it wants to change and may not without a yes. The same request as on Home and in Triggers. `within`: it comes from the fix, and stands in its block. */
export function Asks({ asked, within = false }: { asked: Request; within?: boolean }) {
  const open = useOpen();
  const decide = useAct(decideFn);
  const [most, setMost] = useState(MOST);
  const page = useFn(approvalPageFn, { id: asked.id }, { enabled: asked.status === "waiting" });
  const jobs = (page.data?.jobs ?? []).toReversed();
  const [verb = "", ...what] = asked.change.says.split(" ");
  const answer = (yes: boolean) => decide.mutate({ id: asked.id, yes }, { onError: refused });
  const working = (yes: boolean) => decide.isPending && decide.variables?.yes === yes;
  const word = asked.status !== "waiting" ? <Tag tone="quiet">{asked.status === "used" ? (asked.outcome ?? "Done") : "Allowed"}</Tag> : undefined;
  const act = asked.status === "waiting" && <><Button disabled={decide.isPending} working={working(false)} onClick={() => answer(false)}>Refuse</Button><Button disabled={decide.isPending} working={working(true)} onClick={() => answer(true)}>Allow</Button></>;
  const more = jobs.length > most && <Button kind="quiet" onClick={() => setMost(most + 40)}>{`${Math.min(40, jobs.length - most)} more`}</Button>;
  const list = jobs.length > 0 && <Table fit label={asked.change.says} columns={!within && jobs.some(({ customer }) => customer) ? JOBS : UNNAMED} rows={jobs} most={most} rowId={({ id }) => id} onOpen={(id) => open({ is: "run", id })} empty="" />;
  if (within) return <Within title={verb} meta={count(jobs.length || 1)} actions={<>{more}{word}{act}</>}>{list || <Pad><p>{what.join(" ")}</p></Pad>}</Within>;
  return <Block kind="run" title={verb} tag={word} meta={what.join(" ")} actions={act} footer={more || undefined} ruled>{list}</Block>;
}

const DREW: Record<Step["kind"], Kind> = { traces: "traces", release: "release", test: "service", pull: "file", logs: "logs", issue: "issue" };
const sizeOf = (diff: string) => ({ more: diff.match(/^\+(?!\+\+)/gm)?.length ?? 0, less: diff.match(/^-(?!--)/gm)?.length ?? 0 });
const titleOf = ({ result, agent }: One) => (result.pull ? "Suggested fix" : agent);
/** What stands there while the next one waits. What it asks for is a head, the names of its columns and a job. */
export const sessionPlanOf = (session: One, asks: number) => ({ title: titleOf(session), lines: 1 + Number(Boolean(session.fix)) + session.steps.filter(({ kind }) => kind !== "pull").length + 3 * asks });
export const SessionToCome = ({ title, lines }: ReturnType<typeof sessionPlanOf>) => <Block kind="agent" title={title} ruled><Lines label="What it did" waiting={lines} /></Block>;
/** Who is on it and how far: the fix that waits, what it changed, what it read to find it, and what it asks for. What it read is what Vigie answered, the rest is its word. */
export function Session({ issue, session, asks }: { issue: IssuePage; session: One; asks: readonly Request[] }) {
  const stop = useAct(stopSessionFn);
  const { id, result: { word, bad, pull, url }, agent, at, took, steps, says, isOpen, thread, channel, fix } = session;
  const size = fix && sizeOf(fix.diff);
  return (
    <Block
      kind="agent"
      tone={bad ? "bad" : undefined}
      title={titleOf(session)}
      link={!pull && thread ? <a href={thread} target="_blank" rel="noreferrer" /> : undefined}
      actions={<State tone={bad ? "bad" : pull ? "good" : isOpen ? "new" : "quiet"}>{word}</State>}
      footer={bad ? <ButtonLink render={<Go to="/alerts/triggers/connect" search={{ id: channel }} />}>Check it</ButtonLink> : isOpen ? <Button working={stop.isPending} onClick={() => stop.mutate({ id }, { onError: refused })}>Take its key back</Button> : undefined}
      ruled
    >
      {says && <Pad><p>{says}</p></Pad>}
      <Lines label="What it did">
        {pull && url && <Line name={<Named kind="branch">{`PR #${pull}`}</Named>} note={agent} figure={`${length(Math.max(60_000, took ?? 0))} of work`} to={url} />}
        {fix && size && <Line name={<Ident>{fix.file ?? "Changes"}</Ident>} figure={{ value: `+${count(size.more)}`, unit: `\u2212${count(size.less)}` }} under={<Shares format={count} parts={[{ id: "more", label: "Added", value: size.more }, { id: "less", label: "Removed", value: size.less, as: "before" }]} />} />}
        {!pull && <Line name="Started" note={took === null ? undefined : `${length(Math.max(60_000, took))} of work`} figure={ago(at)} />}
        {steps.filter(({ kind }) => kind !== "pull").map(({ at: time, kind, says: name, found, to }) => {
          const said = { name: <Named kind={DREW[kind]}>{name}</Named>, note: clock(time), figure: kind === "traces" && issue.errors >= Number(found) ? `${found} of ${count(issue.errors)}` : found };
          return to ? <Line key={kind} {...said} to={to.startsWith("/") ? { to } : to} /> : <Line key={kind} {...said} />;
        })}
      </Lines>
      {asks.map((each) => <Asks key={each.id} asked={each} within />)}
    </Block>
  );
}
