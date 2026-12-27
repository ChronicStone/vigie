import { useState } from "react";
import type { AskedJob } from "@server/api/agents-page.ts";
import type { sessionsOf, Step } from "@server/api/triggers.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { approvalPageFn } from "@web/fns/settings.ts";
import { stopSessionFn } from "@web/fns/triggers.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { at as when, clock, count, length } from "@web/lib/say.ts";
import { Block, Button, ButtonLink, Code, columnsOf, Ident, Line, Lines, Name, Named, Pad, Table, Tag, toast, type Columns, type Kind } from "../kit/index.ts";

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
export function Fix({ agent, fix: { file, diff, pull, url } }: { agent: string; fix: NonNullable<One["fix"]> }) {
  return (
    <Block kind="agent" title="Fix" tag={<Tag tone="quiet">{agent}</Tag>} meta={file && <Ident>{file}</Ident>} actions={url && <ButtonLink kind="quiet" render={<a href={url} target="_blank" rel="noreferrer" />}>{`#${pull}`}</ButtonLink>}>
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
const MOST = 10;
/** What it wants to change and may not without a yes. The same request as on Home and in Triggers. */
export function Asks({ asked }: { asked: Sessions["asks"][number] }) {
  const open = useOpen();
  const decide = useAct(decideFn);
  const [most, setMost] = useState(MOST);
  const page = useFn(approvalPageFn, { id: asked.id }, { enabled: asked.status === "waiting" });
  const jobs = (page.data?.jobs ?? []).toReversed();
  const [verb = "", ...what] = asked.change.says.split(" ");
  const answer = (yes: boolean) => decide.mutate({ id: asked.id, yes }, { onError: (error) => toast(errorText(error)) });
  const working = (yes: boolean) => decide.isPending && decide.variables?.yes === yes;
  const after = asked.after && asked.status !== "used" && <Tag tone="quiet">{asked.session?.pull ? `After #${asked.session.pull}` : "After the fix"}</Tag>;
  return (
    <Block kind="run" title={verb} tag={<>{after}{asked.status !== "waiting" && <Tag tone="quiet">{asked.status === "used" ? (asked.outcome ?? "Done") : "Allowed"}</Tag>}</>} meta={what.join(" ")} actions={asked.status === "waiting" && <><Button disabled={decide.isPending} working={working(false)} onClick={() => answer(false)}>Refuse</Button><Button disabled={decide.isPending} working={working(true)} onClick={() => answer(true)}>Allow</Button></>} footer={jobs.length > most ? <Button onClick={() => setMost(most + 40)}>{`${Math.min(40, jobs.length - most)} more`}</Button> : undefined} ruled>
      {jobs.length > 0 && <Table fit label={asked.change.says} columns={jobs.some(({ customer }) => customer) ? JOBS : UNNAMED} rows={jobs} most={most} rowId={({ id }) => id} onOpen={(id) => open({ is: "run", id })} empty="" />}
    </Block>
  );
}

const DREW: Record<Step["kind"], Kind> = { traces: "traces", release: "release", test: "service", pull: "file", logs: "logs", issue: "issue" };
/** What it did, in order. What it read is what Vigie answered, the rest is its word. */
export function Session({ issue, session }: { issue: IssuePage; session: One }) {
  const stop = useAct(stopSessionFn);
  const { id, result: { word, bad }, agent, took, steps, says, isOpen, thread, channel } = session;
  return (
    <Block
      kind="agent"
      tone={bad ? "bad" : undefined}
      title={agent}
      link={thread ? <a href={thread} target="_blank" rel="noreferrer" /> : undefined}
      tag={<Tag tone={bad ? "bad" : "quiet"}>{word}</Tag>}
      actions={took !== null && !bad && <span>{length(Math.max(60_000, took))}</span>}
      footer={bad ? <ButtonLink render={<Go to="/alerts/triggers/connect" search={{ id: channel }} />}>Check it</ButtonLink> : isOpen ? <Button working={stop.isPending} onClick={() => stop.mutate({ id }, { onError: (error) => toast(errorText(error)) })}>Take its key back</Button> : undefined}
      ruled={steps.length > 0 || Boolean(says)}
    >
      {steps.length > 0 && <Lines label="What it did">{steps.map(({ at, kind, says, found, to }) => {
        const said = { name: <Named kind={DREW[kind]}>{says}</Named>, note: clock(at), figure: kind === "traces" && issue.errors >= Number(found) ? `${found} of ${count(issue.errors)}` : found };
        return to ? <Line key={kind} {...said} to={to.startsWith("/") ? { to } : to} /> : <Line key={kind} {...said} />;
      })}</Lines>}
      {says && <Pad><p>{says}</p></Pad>}
    </Block>
  );
}
