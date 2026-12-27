import { createFileRoute } from "@tanstack/react-router";
import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { agentPage, connectTexts } from "@server/api/triggers.ts";
import type { AgentKind } from "@server/triggers/model.ts";
import { z } from "@web/lib/search.ts";
import { addAgentFn, agentPageFn, changeAgentFn, connectTextsFn, removeAgentFn, renewAgentFn, testAgentFn } from "@web/fns/triggers.ts";
import { useFn } from "@web/lib/api.ts";
import { hms } from "@web/lib/format.ts";
import { Read, Answer, Block, Button, ButtonLink, Confirm, Dialog, Field, Hole, Icon, IconButton, Menu, MenuItem, PixelIcon, Segmented, Sheet, Tag, toast, type Kind, toClipboard } from "../kit/index.ts";
import { useDo } from "../settings/again.tsx";
import { UNREADABLE } from "../settings/company.ts";
import { when } from "../settings/words.ts";
import { BarTools, PageName } from "../shell/bar.tsx";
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
  const { id, kind = "t3" } = Route.useSearch();
  const texts = useFn(connectTextsFn, undefined as never, { staleTime: 60_000 });
  const agent = useFn(agentPageFn, { id: id ?? "" }, { enabled: id !== undefined, refetchInterval: 2_000 });
  const [secrets, setSecrets] = useState<Secrets>({ of: "" });
  const [copied, setCopied] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <PageName up={LIST}>{id === undefined ? "Connect" : (agent.data?.name ?? "Agent")}</PageName>
      <Answer of={id === undefined || agent.data ? texts : agent} waiting={<PathWait kind={agent.data?.kind ?? kind} isNew={id === undefined} />}>{() => texts.data && <Path texts={texts.data} kind={agent.data?.kind ?? kind} agent={id === undefined ? undefined : agent.data} secrets={secrets.of === id ? secrets : { of: "" }} setSecrets={setSecrets} copied={copied} setCopied={setCopied} />}</Answer>
    </>
  );
}

/** The same steps, before their texts are there. */
function PathWait({ kind, isNew }: { kind: AgentKind; isNew: boolean }) {
  const names = { t3: ["Text", "Signing secret", "Key", "Address"], claude: ["Prompt", ".mcp.json", "VIGIE_KEY", "Address", "Token"], agent: ["Signing secret", "Key", "Address"] }[kind];
  return (
    <>
    <BarTools alone>{null}</BarTools>
    <Sheet>
      <Block span={12} kind="agent" title={isNew ? "Program" : AGENT[kind]} actions={isNew && <Programs kind={kind} />}>
        <ol className={css.steps}>{names.map((name) => <Step key={name} name={name} done={false} value={<Hole w={name === "Address" || name === "Token" ? "min(320px, 90%)" : 56} />}>{name !== "Token" && <Hole w={56} as="control" />}</Step>)}</ol>
      </Block>
      <Test agent={undefined} kind={kind} isNext={false} isLocal={false} />
    </Sheet>
    </>
  );
}
function Programs({ kind, onPick }: { kind: AgentKind; onPick?: () => void }) {
  const navigate = Route.useNavigate();
  return <Segmented label="Program" options={KINDS.map((value) => ({ value, label: AGENT[value] }))} value={kind} onChange={(to) => { onPick?.(); void navigate({ to: ".", replace: true, search: { kind: to } }); }} />;
}

/** What was copied is in the clipboard: nobody else can know that it was pasted too. */
const copy = (text: string) => toClipboard(text).then((took) => { if (!took) toast("Select it and copy"); return took; });
const linesOf = (text: string) => `${text.split("\n").length} lines`;

function Path({ texts, kind, agent, secrets, setSecrets, copied, setCopied }: { texts: Texts; kind: AgentKind; agent: Agent | undefined; secrets: Secrets; setSecrets: (secrets: Secrets) => void; copied: ReadonlySet<string>; setCopied: Dispatch<SetStateAction<ReadonlySet<string>>> }) {
  const navigate = Route.useNavigate();
  const [reading, setReading] = useState<{ name: string; text: string } | null>(null);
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
  const prompt = kind === "agent" ? (agent?.prompt ?? texts.agent) : texts[kind];
  const needed = [...(kind === "agent" ? [] : ["text"]), ...(kind === "claude" ? ["file"] : ["secret"]), "key"];
  /** The one thing to do now carries the white button. */
  const next = needed.find((name) => !has(name)) ?? (agent?.host ? (isConnected ? null : "test") : "address");
  const text = (name: string, label: string, value: string) => <Step key={name} name={label} done={has(name)} value={<button type="button" className={css.read} onClick={() => setReading({ name: label, text: value })}>{linesOf(value)}</button>}><Copy next={next === name} done={copied.has(name)} onClick={() => take(name, value)} /></Step>;
  const one = (which: Which, label: string) => <Step key={which} name={label} done={has(which)} value={secrets[which] ? <code>{`${secrets[which].slice(0, 10)}…`}</code> : which === "secret" && lost?.secret ? <span className={css.lost}>{UNREADABLE}</span> : agent ? "Set" : ""}>{agent && !secrets[which] ? <Button kind={which === "secret" && lost?.secret ? "primary" : "secondary"} onClick={() => setRenewing(which)}>Renew</Button> : <Copy next={next === which} done={copied.has(which)} working={add.working} onClick={() => secret(which)} />}</Step>;
  return (
    <>
      <BarTools alone>
        {agent && <More agent={agent} />}
        {isConnected && <ButtonLink kind="primary" render={<Go to="/alerts/triggers/new" />}>New trigger</ButtonLink>}
      </BarTools>
      <Sheet>
        <Block span={12} kind="agent" title={agent ? AGENT[kind] : "Program"} actions={!agent && <Programs kind={kind} onPick={() => setCopied(new Set())} />}>
          <ol className={css.steps}>
            {kind !== "agent" && text("text", kind === "claude" ? "Prompt" : "Text", prompt)}
            {kind === "claude" && text("file", ".mcp.json", mcpFile(texts.mcp))}
            {kind !== "claude" && one("secret", "Signing secret")}
            {one("key", kind === "claude" ? "VIGIE_KEY" : "Key")}
            {kind === "agent" && agent && <OwnPrompt agent={agent} text={prompt} />}
            <Address key={agent?.id ?? kind} kind={kind} agent={agent} isNext={next === "address"} />
          </ol>
        </Block>
        <Test agent={agent} kind={kind} isNext={next === "test"} isLocal={texts.isLocal} />
      </Sheet>
      {reading && <Dialog open onOpenChange={() => setReading(null)} kind="message" title={reading.name} actions={<Button onClick={() => take(reading.name === ".mcp.json" ? "file" : "text", reading.text)}>Copy</Button>}><Words>{reading.text}</Words></Dialog>}
      <Confirm open={renewing !== null} onOpenChange={() => { setRenewing(null); renew.reset(); }} title={renewing === "key" ? "Another key?" : "Another signing secret?"} action="Renew" keep="Keep" working={renew.working} onConfirm={() => agent && renewing && renew.run({ id: agent.id, which: renewing }, (made) => { const value = made[renewing]; if (value) { setSecrets({ ...secrets, of: agent.id, [renewing]: value }); take(renewing, value); } setRenewing(null); })}>{renew.wrong || "The one it has stops working now."}</Confirm>
      {add.again}{renew.again}
    </>
  );
}

const Words = ({ children }: { children: string }) => <div className={css.prompt} style={{ padding: 0 }}>{children.split(/\n+/).filter(Boolean).map((line) => (line === "---" ? <hr key={line} /> : <p key={line}>{line}</p>))}</div>;
const mcpFile = (url: string) => JSON.stringify({ mcpServers: { vigie: { type: "http", url, headers: { Authorization: "Bearer ${VIGIE_KEY}" } } } }, null, 2);

function Step({ name, done, value, children }: { name: string; done: boolean; value: ReactNode; /** Its one control. */ children: ReactNode }) {
  return <li><span className={css.mark} data-done={done || undefined} role="img" aria-label={done ? "Done" : "To do"}>{done && <Icon name="check" size={12} />}</span><b><Read>{name}</Read></b><span data-value="">{value}</span><span data-act="">{children}</span></li>;
}
const Copy = ({ next, done, working, onClick }: { next: boolean; done: boolean; working?: boolean; onClick: () => void }) => <Button kind={next ? "primary" : "secondary"} working={working} onClick={onClick}>{done ? "Copy again" : "Copy"}</Button>;

/** An address of one's own gets it with each event, so there it can be changed. */
function OwnPrompt({ agent, text }: { agent: Agent; text: string }) {
  const [own, setOwn] = useState<string | null>(null);
  const save = useDo(changeAgentFn);
  return (
    <>
      <Step name="Prompt" done value={linesOf(text)}><Button onClick={() => setOwn(text)}>Edit</Button></Step>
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
  const keep = () => agent && address.trim() && (kind !== "claude" || token.trim()) && save.run({ id: agent.id, address, ...(kind === "claude" && { token }) }, () => { setAddress(""); setToken(""); setOpen(false); });
  const onKeyDown = (event: { key: string }) => { if (event.key === "Enter") keep(); };
  if (isShut) return <Step name="Address" done value={agent!.host}><Button onClick={() => setOpen(true)}>Change</Button></Step>;
  return (
    <>
      <Step name="Address" done={false} value={<Field label="Address" hideLabel mono disabled={!agent} placeholder={LIKE[kind]} value={address} error={save.wrong || (lost?.address && !address ? UNREADABLE : undefined)} autoComplete="off" spellCheck={false} onValueChange={(next: string) => { setAddress(next); save.reset(); }} onKeyDown={onKeyDown} />}>
        {isOpen && <Button onClick={() => setOpen(false)}>Cancel</Button>}
        <Button kind={isNext && address ? "primary" : "secondary"} disabled={!agent} working={save.working} onClick={keep}>Save</Button>
      </Step>
      {kind === "claude" && <Step name="Token" done={false} value={<Field label="Token" hideLabel mono type="password" disabled={!agent} error={lost?.secret && !token ? UNREADABLE : undefined} value={token} autoComplete="off" onValueChange={(next: string) => setToken(next)} onKeyDown={onKeyDown} />}>{null}</Step>}
      {save.again}
    </>
  );
}

/** What each refusal means there, in two or three words. */
const REFUSED: Record<string, string> = { 401: "another secret", 403: "not allowed", 404: "nothing there", 409: "switched off", 410: "address gone", 429: "too many" };
const refusal = (why: string) => (REFUSED[why] ? `${why}, ${REFUSED[why]}` : why === "filtered" ? "Filtered out" : why === "no answer" ? "Silent" : `Refused, ${why}`);
/** Taken is not enough: it is connected once the agent itself called Vigie. */
function Test({ agent, kind, isNext, isLocal }: { agent: Agent | undefined; kind: AgentKind; isNext: boolean; isLocal: boolean }) {
  const send = useDo(testAgentFn);
  const test = agent?.test;
  const isWaiting = Boolean(test && !test.heard && !test.refused && !test.silent);
  const clock = (at: number) => (Date.now() - at < 12 * 3_600_000 ? hms(at) : when(at));
  const heard = test ? test.heard : agent?.heard;
  const stops: { name: string; kind: Kind; says: string; at?: number | null; wrong?: string }[] = [
    { name: "Vigie", kind: "bell", says: "Sent", at: test?.at },
    { name: AGENT[kind], kind: "service", says: "Taken", at: test?.sent, wrong: test?.refused ? refusal(test.refused) : undefined },
    { name: "Agent", kind: "agent", says: "Answered", at: heard, wrong: test?.silent ? "Silent" : undefined },
  ];
  const state = (stop: (typeof stops)[number]) => ({ "data-lit": (!stop.wrong && Boolean(stop.at || (!test && heard))) || undefined, "data-bad": stop.wrong ? true : undefined });
  return (
    <Block span={12} kind="run" title="Test" tag={agent?.heard && !test?.refused && !test?.silent ? <Tag tone="quiet">Connected</Tag> : isLocal && <Tag tone="quiet">This computer only</Tag>} meta={send.wrong || undefined} actions={<Button kind={isNext ? "primary" : "secondary"} disabled={!agent?.host} working={send.working || isWaiting} onClick={() => agent && send.run({ id: agent.id })}>{test ? "Send again" : "Send"}</Button>}>
      <ol className={css.path}>
        <li aria-hidden="true"><i data-end="" /></li>
        {stops.map((stop, i) => <li key={stop.says}>{i > 0 && <i {...state(stop)} />}<span className={css.stop} {...state(stop)}><span><PixelIcon kind={stop.kind} size={18} plain /></span><b>{stop.name}</b><small>{stop.wrong ?? (stop.at ? `${stop.says} ${clock(stop.at)}` : stop.says)}</small></span></li>)}
        <li aria-hidden="true"><i data-end="" /></li>
      </ol>
      {send.again}
    </Block>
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
