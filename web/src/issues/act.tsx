import { useState } from "react";
import type { IssueMakeup } from "@server/api/grouping.ts";
import type { IssuePage } from "@server/api/issues.ts";
import type { Priority } from "@server/api/reliability.ts";
import { assigneesFn, judgeIssueFn } from "@web/fns/issues.ts";
import { linearIssueFn, muteIssuesFn, unmuteFn, updateIssueFn } from "@web/fns/reliability.ts";
import { askAgentFn, sessionsFn } from "@web/fns/triggers.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { Button, Checkbox, Field, FormDialog, IconButton, Menu, MenuItem, MenuLine, Segmented, Select, useCopied } from "../kit/index.ts";
import { useDo } from "../settings/again.tsx";
import { useShellData } from "../shell/data.ts";
import { refused, sayGone } from "../shell/refused.ts";
import { beganWith, briefOf } from "./brief.ts";
import { linesOf, MergeInto, Split } from "./group.tsx";
import { PRIORITIES } from "./priority.tsx";

const NOBODY = "";

/** Everything a person does to an issue. The list and the page offer the same things. Nothing is offered before it is there. */
export function useIssueActs(issue: IssuePage | undefined) {
  const update = useAct(updateIssueFn);
  const judge = useAct(judgeIssueFn);
  const unmute = useAct(unmuteFn);
  const linear = useAct(linearIssueFn);
  const me = useShellData().data?.me.name;
  const [copied, copy] = useCopied();
  // What was done shows in the page itself. Only a refusal needs words of its own.
  const told = { onError: refused };
  const fp = issue?.fp ?? "";
  return {
    working: update.isPending || judge.isPending || linear.isPending || unmute.isPending,
    mine: Boolean(me) && issue?.assignee === me,
    take: () => me && update.mutate({ fps: [fp], assignee: me }, told),
    rank: (priority: Priority | null) => update.mutate({ fps: [fp], priority }, told),
    note: (comment: string, then: () => void) => update.mutate({ fps: [fp], comment }, { ...told, onSuccess: then }),
    fixed: () => judge.mutate({ fps: [fp], verdict: "fixed" }, told),
    watch: () => judge.mutate({ fps: [fp], verdict: "watch" }, told),
    undo: () => (issue?.muted ? unmute.mutate({ id: issue.muted.id }, told) : judge.mutate({ fps: [fp], verdict: "undo" }, told)),
    ticket: () => linear.mutate({ fp }, told),
    handOver: () => issue && copy(briefOf(issue, beganWith(issue), `${location.origin}/issues/${fp}${location.search}`)),
    copied,
  };
}
export type IssueActs = ReturnType<typeof useIssueActs>;

/** The one action that comes next: take it, then say it is fixed. */
export function NextStep({ issue, acts, kind = "primary" }: { issue: IssuePage; acts: IssueActs; /** Something else is the next move. */ kind?: "primary" | "secondary" }) {
  if (issue.view !== "open") return <Button working={acts.working} onClick={acts.undo}>Open again</Button>;
  if (issue.assignee) return <Button kind={kind} working={acts.working} onClick={acts.fixed}>Mark as fixed</Button>;
  return <Button kind={kind} working={acts.working} onClick={acts.take}>Take it</Button>;
}

/** Starts one that is connected, or copies what another needs to start, and where it finds the rest. */
export function HandOver({ issue, acts }: { issue: IssuePage; acts: IssueActs }) {
  const { agents = [], session } = useFn(sessionsFn, { issue: issue.fp }).data ?? {};
  const [asked, setAsked] = useState<{ id: string; name: string } | null>(null);
  if (session?.isOpen) return null;
  if (!agents.length) return <Button icon={acts.copied === "Copied" ? "check" : "copy"} onClick={acts.handOver}>{acts.copied || "Give to an agent"}</Button>;
  return (
    <>
      <Menu align="end" trigger={<Button caret icon={acts.copied === "Copied" ? "check" : undefined}>{acts.copied || "Give to an agent"}</Button>}>
        {agents.map((agent) => <MenuItem key={agent.id} onSelect={() => setAsked(agent)}>{agent.name}</MenuItem>)}
        <MenuLine />
        <MenuItem icon="copy" onSelect={acts.handOver}>Copy for another</MenuItem>
      </Menu>
      {asked && <Start issue={issue} agent={asked} onClose={() => setAsked(null)} />}
    </>
  );
}

/** What is known already goes on the timeline, where the agent reads it. */
function Start({ issue, agent, onClose }: { issue: IssuePage; agent: { id: string; name: string }; onClose: () => void }) {
  const [note, setNote] = useState("");
  const ask = useDo(askAgentFn);
  return (
    <FormDialog kind="agent" title={agent.name} save="Start" doing={ask} onClose={onClose} onSave={() => ask.run({ issue: issue.fp, agent: agent.id, note }, onClose)}>
      <Field label="Already known" lines={3} maxLength={2000} value={note} onValueChange={setNote} />
    </FormDialog>
  );
}

export type Asked = "expected" | "give" | "priority" | "merge" | "split";
export function MoreActs({ issue, acts, makeup, asks, setAsks }: { issue: IssuePage; acts: IssueActs; /** What can be taken out of it. */ makeup?: IssueMakeup; /** The form that is open: the page opens some of them too. */ asks: Asked | null; setAsks: (asks: Asked | null) => void }) {
  const open = issue.view === "open";
  return (
    <>
      <Menu align="end" trigger={<IconButton icon="more" label="More" />}>
        {open && !issue.assignee && <MenuItem onSelect={acts.fixed}>Mark as fixed</MenuItem>}
        <MenuItem onSelect={() => setAsks("give")}>{issue.assignee ? "Give to someone else" : "Give to someone"}</MenuItem>
        <MenuItem onSelect={() => setAsks("priority")} aside={issue.priority ? PRIORITIES[issue.priority] : undefined}>Priority</MenuItem>
        {open && <><MenuLine /><MenuItem onSelect={() => setAsks("expected")}>It is expected</MenuItem>{issue.verdict?.says !== "watch" && <MenuItem onSelect={acts.watch}>Watch it</MenuItem>}</>}
        <MenuLine />
        <MenuItem onSelect={() => setAsks("merge")}>Merge issues into it</MenuItem>
        {makeup && linesOf(makeup).length > 1 && <MenuItem onSelect={() => setAsks("split")}>Take a message out</MenuItem>}
        {(issue.ticket || issue.ticketReady) && <MenuLine />}
        {issue.ticket ? <MenuItem icon="open" onSelect={() => window.open(issue.ticket!, "_blank", "noopener")}>Open in Linear</MenuItem> : issue.ticketReady && <MenuItem onSelect={acts.ticket}>File in Linear</MenuItem>}
      </Menu>
      {asks === "expected" && <Expected fps={[issue.fp]} onClose={() => setAsks(null)} />}
      {asks === "merge" && <MergeInto issue={issue} onClose={() => setAsks(null)} />}
      {asks === "split" && makeup && <Split issue={issue} makeup={makeup} onClose={() => setAsks(null)} />}
      {asks === "priority" && <Rank issue={issue} acts={acts} onClose={() => setAsks(null)} />}
      {asks === "give" && <Give fps={[issue.fp]} has={issue.assignee} onClose={() => setAsks(null)} />}
    </>
  );
}

/** The next person must be able to trust that it is expected, so the reason is asked. */
export function Expected({ fps, onClose, onDone = onClose }: { fps: readonly string[]; onClose: () => void; onDone?: () => void }) {
  const judge = useAct(judgeIssueFn);
  const mute = useAct(muteIssuesFn);
  const [why, setWhy] = useState("");
  const [alike, setAlike] = useState(false);
  const [error, setError] = useState<string>();
  const save = () => {
    if (!why.trim()) return setError(`Say why ${fps.length > 1 ? "they are" : "it is"} expected`);
    const onError = (failed: Error) => setError(errorText(failed));
    if (alike) mute.mutate({ fp: fps[0]!, reason: why.trim() }, { onSuccess: onDone, onError });
    else judge.mutate({ fps: [...fps], verdict: "expected", note: why.trim() }, { onSuccess: (told) => { onDone(); sayGone(told); }, onError });
  };
  return (
    <FormDialog kind="issue" title={fps.length > 1 ? `${fps.length} issues are expected` : "It is expected"} doing={{ working: judge.isPending || mute.isPending }} onSave={save} onClose={onClose}>
      <Field label="Why" value={why} error={error} onValueChange={(next: string) => { setWhy(next); setError(undefined); }} />
      {fps.length === 1 && <Checkbox on={alike} onChange={setAlike}>Every error like it</Checkbox>}
    </FormDialog>
  );
}

export function Give({ fps, has = null, onClose, onDone = onClose }: { fps: readonly string[]; /** Who has it now. */ has?: string | null; onClose: () => void; onDone?: () => void }) {
  const people = useFn(assigneesFn, undefined).data;
  const give = useAct(updateIssueFn);
  const [who, setWho] = useState(has ?? NOBODY);
  const names = people ?? (has ? [has] : []);
  return (
    <FormDialog kind="person" title={fps.length > 1 ? `Give ${fps.length} issues to` : "Give it to"} doing={{ working: give.isPending, wrong: give.error ? errorText(give.error) : undefined }} onSave={() => give.mutate({ fps: [...fps], assignee: who || null }, { onSuccess: (told) => { onDone(); sayGone(told); } })} onClose={onClose}>
      <Select label="Person" disabled={!people} options={[{ value: NOBODY, label: "Nobody" }, ...names.map((name) => ({ value: name, label: name }))]} value={who} onChange={setWho} />
    </FormDialog>
  );
}

const UNRANKED = "none";
function Rank({ issue, acts, onClose }: { issue: IssuePage; acts: IssueActs; onClose: () => void }) {
  const [priority, setPriority] = useState<Priority | typeof UNRANKED>(issue.priority ?? UNRANKED);
  const save = () => { if (priority !== (issue.priority ?? UNRANKED)) acts.rank(priority === UNRANKED ? null : priority); onClose(); };
  return (
    <FormDialog kind="issue" title="Priority" onSave={save} onClose={onClose}>
      <div><Segmented label="Priority" value={priority} onChange={setPriority} options={[{ value: UNRANKED, label: "None" }, { value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} /></div>
    </FormDialog>
  );
}
