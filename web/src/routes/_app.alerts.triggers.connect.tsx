import { createFileRoute } from "@tanstack/react-router";
import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { agentPage, connectTexts } from "@server/api/triggers.ts";
import type { AgentKind } from "@server/triggers/model.ts";
import { z } from "@web/lib/search.ts";
import { addAgentFn, agentPageFn, changeAgentFn, connectTextsFn, removeAgentFn, renewAgentFn, testAgentFn } from "@web/fns/triggers.ts";
import { useFn } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { hms } from "@web/lib/format.ts";
import { Answer, Block, Button, ButtonLink, Code, type Columns, columnsOf, Confirm, Dialog, Empty, Field, Hole, IconButton, linesOf, type LinesToCome, Menu, MenuItem, Read, Sheet, Split, State, Table, Tabs, Tag, toast, toClipboard, usePlan } from "../kit/index.ts";
import { useDo } from "../settings/again.tsx";
import { UNREADABLE } from "../settings/company.ts";
import { when } from "../settings/words.ts";
import { BarTools, PageName } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";
import { Go, useGo } from "../shell/go.tsx";
import css from "../triggers/triggers.module.css";
import { AGENT, LIST } from "../triggers/words.ts";

const KINDS = ["t3", "claude", "agent"] as const;
const search = z.object({ kind: z.enum(KINDS).optional().catch(undefined), /** One that has its secrets already. */ id: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/alerts/triggers/connect")({ staticData: { tools: [] }, validateSearch: search, component: Connect });

type Agent = ReturnType<typeof agentPage>;
type Texts = ReturnType<typeof connectTexts>;
type Which = "secret" | "key";
/** Only this page has them, and only until it is left. */
type Secrets = { of: string; secret?: string | null; key?: string | null };

function Connect() {
  const may = useShellData().data?.me.may;
  if (!may || may.includes("project:manage")) return <Program />;
  return <><PageName up={LIST}>Connect</PageName><Sheet><Block span={12} kind="agent" title="Program"><Empty>Ask someone who manages this project</Empty></Block></Sheet></>;
}
function Program() {
  const { id, kind = "t3" } = Route.useSearch();
  const texts = useFn(connectTextsFn, undefined as never, { staleTime: 60_000 });
  const agent = useFn(agentPageFn, { id: id ?? "" }, { enabled: id !== undefined, refetchInterval: 2_000 });
  const [secrets, setSecrets] = useState<Secrets>({ of: "" });
  const [copied, setCopied] = useState<ReadonlySet<string>>(new Set());
  const is = agent.data?.kind ?? kind;
  const isHere = texts.data && (id === undefined || agent.data);
  const plan = usePlan<Plan>(`connect ${is}`, isHere && { prompt: linesOf(shown(promptOf(texts.data!, is, agent.data))), event: linesOf(eventOf(texts.data!, is, agent.data)) }, FIRST[is]);
  return (
    <>
      <PageName up={LIST}>{id === undefined ? "Connect" : (agent.data?.name ?? "Agent")}</PageName>
      <Answer of={id === undefined || agent.data ? texts : agent} waiting={<PathWait kind={is} plan={plan} isNew={id === undefined} />}>{() => texts.data && <Path texts={texts.data} kind={is} agent={id === undefined ? undefined : agent.data} secrets={secrets.of === id ? secrets : { of: "" }} setSecrets={setSecrets} copied={copied} setCopied={setCopied} />}</Answer>
    </>
  );
}

/** The lines of the texts it copies, for its next wait: they are long, and go on under themselves. */
type Plan = { prompt: LinesToCome | number; event: LinesToCome | number };
const FIRST: Record<AgentKind, Plan> = { t3: { prompt: 24, event: 19 }, claude: { prompt: 10, event: 19 }, agent: { prompt: 12, event: 19 } };
const promptOf = (texts: Texts, kind: AgentKind, agent: Agent | undefined) => (kind === "agent" ? (agent?.prompt ?? texts.agent) : texts[kind]);
const eventOf = (texts: Texts, kind: AgentKind, agent: Agent | undefined) => { const event = agent?.event ?? texts.event; return JSON.stringify(kind === "agent" ? { ...event, prompt: "…" } : event, null, 2); };
/** The same blocks, before their texts are there. */
function PathWait({ kind, plan, isNew }: { kind: AgentKind; plan: Plan; isNew: boolean }) {
  const names = { t3: ["Signing secret", "Key", "Address"], claude: ["VIGIE_KEY", "Address", "Token"], agent: ["Signing secret", "Key", "Address"] }[kind];
  return (
    <Split label="Test" rail={<Test agent={undefined} kind={kind} isNext={false} isLocal={false} event={plan.event} />}>
      <Block fills {...headOf(kind, isNew)} actions={kind !== "agent" && <Hole w={56} as="control" />}><Code lang="brief" from={1} waiting={plan.prompt} /></Block>
      {kind === "claude" && <Block kind="file" title=".mcp.json" actions={<Hole w={56} as="control" />}><Code lang="json" waiting={11} /></Block>}
      <Block kind="key" title="Connection"><ul className={css.steps}>{names.map((name) => <Step key={name} name={name} done={false} value={name === "Address" || name === "Token" ? <Hole w="100%" as="control" /> : HIDDEN}>{(kind !== "claude" || name !== "Address") && <Hole w={56} as="control" />}</Step>)}</ul></Block>
    </Split>
  );
}
const TABS = KINDS.map((value) => ({ value, label: AGENT[value] }));
/** Until it has an address another program can be chosen. Then it is this one. */
const headOf = (kind: AgentKind, isNew: boolean) => (isNew ? { title: "Program", tabs: <Programs kind={kind} /> } : { title: AGENT[kind], kind: "agent" as const });
function Programs({ kind, onPick }: { kind: AgentKind; onPick?: () => void }) {
  const navigate = Route.useNavigate();
  return <Tabs label="Program" tabs={TABS} value={kind} onChange={(to: AgentKind) => { onPick?.(); void navigate({ to: ".", replace: true, search: { kind: to } }); }} />;
}

/** What was copied is in the clipboard: nobody else can know that it was pasted too. */
const copy = (text: string) => toClipboard(text).then((took) => { if (!took) toast("Select it and copy"); return took; });
/** The rule between what is asked and the text it is asked to keep has no room of its own. */
const shown = (text: string) => text.replace(/\n\n---\n\n/, "\n---\n");
const HIDDEN = "••••••••••••";

function Path({ texts, kind, agent, secrets, setSecrets, copied, setCopied }: { texts: Texts; kind: AgentKind; agent: Agent | undefined; secrets: Secrets; setSecrets: (secrets: Secrets) => void; copied: ReadonlySet<string>; setCopied: Dispatch<SetStateAction<ReadonlySet<string>>> }) {
  const navigate = Route.useNavigate();
  const [renewing, setRenewing] = useState<Which | null>(null);
  const add = useDo(addAgentFn);
  const renew = useDo(renewAgentFn);
  const done = (name: string) => setCopied((now) => new Set([...now, name]));
  const take = (name: string, text: string) => void copy(text).then((it) => it && done(name));
  /** The first copy of a secret makes both: until then nothing of it exists. */
  const secret = (which: Which) => {
    const known = secrets[which];
    if (known) return take(which, known);
    if (agent) return setRenewing(which);
    add.run({ kind }, ({ id, ...made }) => { setSecrets({ of: id, ...made }); take(which, made[which] ?? ""); void navigate({ to: ".", replace: true, search: { id } }); });
  };
  const isConnected = Boolean(agent?.heard);
  // It has an address: what came before was done, whoever did it.
  const lost = agent?.unreadable;
  const has = (name: string) => (name === "secret" && (lost?.secret || agent?.test?.refused === "401") ? false : copied.has(name) || Boolean(agent?.host || lost?.address));
  const prompt = promptOf(texts, kind, agent);
  const needed = [...(kind === "agent" ? [] : ["text"]), ...(kind === "claude" ? ["file"] : ["secret"]), "key"];
  /** The one thing to do now carries the white button. */
  const next = needed.find((name) => !has(name)) ?? (agent?.host ? (isConnected ? null : "test") : "address");
  const taken = (name: string, value: string) => <Copy next={next === name} done={copied.has(name)} onClick={() => take(name, value)} />;
  const isNew = !agent || !(agent.host || lost?.address);
  const one = (which: Which, label: string) => <Step key={which} name={label} done={has(which)} value={which === "secret" && lost?.secret ? <span className={css.lost}>{UNREADABLE}</span> : HIDDEN}>{agent && !secrets[which] ? <Button kind={which === "secret" && lost?.secret ? "primary" : "secondary"} onClick={() => setRenewing(which)}>Renew</Button> : <Copy next={next === which} done={copied.has(which)} working={add.working} onClick={() => secret(which)} />}</Step>;
  return (
    <>
      <BarTools>
        {agent && <More agent={agent} />}
        {isConnected && <ButtonLink kind="primary" render={<Go to="/alerts/triggers/new" />}>New trigger</ButtonLink>}
      </BarTools>
      <Split label="Test" rail={<Test agent={agent} kind={kind} isNext={next === "test"} isLocal={texts.isLocal} event={eventOf(texts, kind, agent)} />}>
        <Block fills {...headOf(kind, isNew)} {...(isNew && { tabs: <Programs kind={kind} onPick={() => setCopied(new Set())} /> })} actions={kind !== "agent" ? taken("text", prompt) : agent && <OwnPrompt agent={agent} text={prompt} />}><Code lang="brief" from={1}>{shown(prompt)}</Code></Block>
        {kind === "claude" && <Block kind="file" title=".mcp.json" actions={taken("file", mcpFile(texts.mcp))}><Code lang="json">{mcpFile(texts.mcp)}</Code></Block>}
        <Block kind="key" title="Connection">
          <ul className={css.steps}>
            {kind !== "claude" && one("secret", "Signing secret")}
            {one("key", kind === "claude" ? "VIGIE_KEY" : "Key")}
            <Address key={agent?.id ?? kind} kind={kind} agent={agent} isNext={next === "address"} />
          </ul>
        </Block>
      </Split>
      <Confirm open={renewing !== null} onOpenChange={() => { setRenewing(null); renew.reset(); }} title={renewing === "key" ? "Another key?" : "Another signing secret?"} action="Renew" keep="Keep" working={renew.working} onConfirm={() => agent && renewing && renew.run({ id: agent.id, which: renewing }, (made) => { const value = made[renewing]; if (value) { setSecrets({ ...secrets, of: agent.id, [renewing]: value }); take(renewing, value); } setRenewing(null); })}>{renew.wrong || "The one it has stops working now."}</Confirm>
      {add.again}{renew.again}
    </>
  );
}

const mcpFile = (url: string) => JSON.stringify({ mcpServers: { vigie: { type: "http", url, headers: { Authorization: "Bearer ${VIGIE_KEY}" } } } }, null, 2);

function Step({ name, done, value, children }: { name: string; done: boolean; value: ReactNode; /** Its one control. */ children: ReactNode }) {
  return <li><State tone={done ? "good" : "open"}><b><Read>{name}</Read></b></State><span data-value="">{value}</span><span data-act="">{children}</span></li>;
}
const Copy = ({ next, done, working, onClick }: { next: boolean; done: boolean; working?: boolean; onClick: () => void }) => <Button kind={next ? "primary" : "secondary"} working={working} onClick={onClick}>{done ? "Copy again" : "Copy"}</Button>;

/** An address of one's own gets it with each event, so there it can be changed. */
function OwnPrompt({ agent, text }: { agent: Agent; text: string }) {
  const [own, setOwn] = useState<string | null>(null);
  const save = useDo(changeAgentFn);
  return (
    <>
      <Button onClick={() => setOwn(text)}>Edit</Button>
      {own !== null && <Dialog open onOpenChange={() => setOwn(null)} kind="message" title="Prompt" actions={<><Button kind="quiet" onClick={() => setOwn(null)}>Cancel</Button><Button kind="primary" working={save.working} onClick={() => save.run({ id: agent.id, prompt: own }, () => setOwn(null))}>Save</Button></>}><Field label="Prompt" hideLabel mono lines={14} value={own} error={save.wrong || undefined} onValueChange={(next: string) => setOwn(next)} /></Dialog>}
      {save.again}
    </>
  );
}

const LIKE: Record<AgentKind, string> = { t3: "https://…/v1/hooks/…", claude: "https://api.anthropic.com/…/fire", agent: "https://…" };
function Address({ kind, agent, isNext }: { kind: AgentKind; agent: Agent | undefined; isNext: boolean }) {
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [isOpen, setOpen] = useState(false);
  const save = useDo(changeAgentFn);
  const lost = agent?.unreadable;
  // The address and the token of a routine are given together.
  const isShut = Boolean(agent?.host) && !isOpen && !(kind === "claude" && lost?.secret);
  const keep = () => agent && !save.working && address.trim() && (kind !== "claude" || token.trim()) && save.run({ id: agent.id, address, ...(kind === "claude" && { token }) }, () => { setAddress(""); setToken(""); setOpen(false); });
  if (isShut) return <Step name="Address" done value={agent!.host}><Button onClick={() => setOpen(true)}>Change</Button></Step>;
  // On the row that ends what is given together.
  const buttons = <>{isOpen && <Button onClick={() => setOpen(false)}>Cancel</Button>}<Button kind={isNext && address ? "primary" : "secondary"} disabled={!agent} working={save.working} onClick={keep}>Save</Button></>;
  return (
    <>
      <Step name="Address" done={false} value={<Field label="Address" hideLabel mono disabled={!agent} placeholder={LIKE[kind]} value={address} error={save.wrong || (lost?.address && !address ? UNREADABLE : undefined)} autoComplete="off" spellCheck={false} onValueChange={(next: string) => { setAddress(next); save.reset(); }} onEnter={keep} />}>{kind !== "claude" && buttons}</Step>
      {kind === "claude" && <Step name="Token" done={false} value={<Field label="Token" hideLabel mono type="password" disabled={!agent} error={lost?.secret && !token ? UNREADABLE : undefined} value={token} autoComplete="off" onValueChange={(next: string) => setToken(next)} onEnter={keep} />}>{buttons}</Step>}
      {save.again}
    </>
  );
}

/** What each refusal means there, in two or three words. */
const REFUSED: Record<string, string> = { 401: "another secret", 403: "not allowed", 404: "nothing there", 409: "switched off", 410: "address gone", 429: "too many" };
const refusal = (why: string) => (REFUSED[why] ? `${why}, ${REFUSED[why]}` : why === "filtered" ? "Filtered out" : why === "no answer" ? "Silent" : `Refused, ${why}`);
type Stop = { name: string; /** What it does, then that it did and when, or what went wrong. */ says: string; tone: "open" | "good" | "bad" };
const stop = columnsOf<Stop>();
const STOPS: Columns<Stop> = [
  stop.accessor("name", { header: "Who", cell: ({ row: { original: { name, tone } } }) => <State tone={tone}><b className={css.lit}>{name}</b></State>, meta: { width: "minmax(132px, 1fr)" } }),
  stop.accessor("says", { header: "Did", cell: ({ row: { original: { says, tone } } }) => <span className={tone === "bad" ? css.lost : css.quiet}>{says}</span>, meta: { width: "minmax(0, 2fr)", align: "end" } }),
];
/** Taken is not enough: it is connected once the agent itself called Vigie. */
function Test({ agent, kind, isNext, isLocal, event }: { agent: Agent | undefined; kind: AgentKind; isNext: boolean; isLocal: boolean; /** What it is sent, or the lines it will have. */ event: string | Plan["event"] }) {
  const send = useDo(testAgentFn);
  const now = useNow();
  const test = agent?.test;
  const isWaiting = Boolean(test && !test.heard && !test.refused && !test.silent);
  const clock = (at: number) => (now - at < 12 * 3_600_000 ? hms(at) : when(at, now));
  const stopOf = (name: string, does: string, did: string, at: number | null | undefined, isNow: boolean, wrong?: string | false | null): Stop => (wrong ? { name, says: wrong, tone: "bad" } : at ? { name, says: `${did} ${clock(at)}`, tone: "good" } : { name, says: isNow ? "Waiting" : does, tone: "open" });
  const rows = [
    stopOf("Vigie", "Sends", "Sent", test?.at, false),
    stopOf(AGENT[kind], "Takes it", "Taken", test?.sent, isWaiting && !test?.sent, test?.refused && refusal(test.refused)),
    stopOf("Agent", "Answers", "Answered", test ? test.heard : agent?.heard, isWaiting && Boolean(test?.sent), test?.silent && "Silent"),
  ];
  return (
    <>
      <Block kind="run" title="Test" tag={agent?.heard && !test?.refused && !test?.silent ? <Tag tone="good">Connected</Tag> : isLocal && <Tag tone="quiet">This computer only</Tag>} meta={send.wrong || undefined} actions={<Button kind={isNext ? "primary" : "secondary"} disabled={!agent?.host} working={send.working || isWaiting} onClick={() => agent && send.run({ id: agent.id })}>{test ? "Send again" : "Send"}</Button>}>
        <Table label="Test" columns={STOPS} rows={rows} rowId={({ name }) => name} fit bare empty="" />
        {send.again}
      </Block>
      <Block kind="message" fills title="Event">{typeof event === "string" ? <Code lang="json">{event}</Code> : <Code lang="json" waiting={event} />}</Block>
    </>
  );
}

function More({ agent }: { agent: Agent }) {
  const go = useGo();
  const [asking, setAsking] = useState(false);
  const remove = useDo(removeAgentFn);
  return (
    <>
      <Menu align="end" trigger={<IconButton icon="more" label="More" />}><MenuItem onSelect={() => setAsking(true)}>Remove</MenuItem></Menu>
      <Confirm open={asking} onOpenChange={(next) => { setAsking(next); remove.reset(); }} title={`Remove ${agent.name}?`} action="Remove" keep="Keep" working={remove.working} onConfirm={() => remove.run({ id: agent.id }, () => go("/alerts/triggers"))}>{remove.wrong || "Its key stops working now."}</Confirm>
      {remove.again}
    </>
  );
}
