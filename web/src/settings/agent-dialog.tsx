import { useState } from "react";
import type { Agent } from "@server/access/agents.ts";
import type { Approval } from "@server/state/approvals.ts";
import { PERMISSIONS, type Permission } from "../access/rights.ts";
import { disconnectAgentFn } from "../fns/agents.ts";
import { agentCallsFn } from "../fns/settings.ts";
import { Button, Code, Confirm, CopyButton, Select } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "./again.tsx";
import css from "./form.module.css";
import { Facts, ReadDialog } from "./form.tsx";
import { counted, date, left, moment } from "./words.ts";
import { wishOf as wish } from "../../../server/state/wish.ts";

export const nameOf = ({ client }: Pick<Agent, "client">) => client.name ?? client.host ?? "An agent";
const isReading = (right: string) => /:read$|^sql:run$|^app-data:sql$/.test(right);
/** "Read", or "Read and change" when one of its rights changes something. */
export const mayOf = ({ rights }: { rights: readonly string[] }) => (rights.length === 0 ? "Nothing" : rights.every(isReading) ? "Read" : "Read and change");

/** One agent somebody connected: what it may do, how much it asks, until when, and the way to stop it. */
export function AgentDialog({ agent, where, onClose }: { agent: Agent; where?: string; onClose: () => void }) {
  const { id, client, person, rights, lastUsed, expires, connected } = agent;
  const [asking, setAsking] = useState(false);
  const { data: calls } = useFn(agentCallsFn, { id });
  const drop = useDo(disconnectAgentFn);
  return (
    <>
      <ReadDialog title={nameOf(agent)} onClose={onClose} actions={<><Button onClick={() => setAsking(true)}>Disconnect</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
        <Facts rows={[["For", person.name], Boolean(client.name && client.host) && ["From", client.host], !!where && ["In", where], ["Last call", lastUsed === null ? "Never" : moment(lastUsed)], ["In 24 hours", calls ? counted(calls.calls, "call") : ""], ["Connected", date(connected)], ["Ends", `${date(expires)}, ${left(expires)} left`]]} />
        <div className={css.shown}><span>{counted(rights.length, "right")}</span><ul className={css.people}>{rights.map((right) => <li key={right}><span>{PERMISSIONS[right as Permission].says}</span></li>)}</ul></div>
      </ReadDialog>
      <Confirm open={asking} onOpenChange={(open) => { setAsking(open); drop.reset(); }} title={`Disconnect ${nameOf(agent)}?`} action="Disconnect" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, onClose)}>
        {drop.wrong || `Its next call is refused, and what it waits for is dropped. ${person.name} can connect it again.`}
      </Confirm>
      {drop.again}
    </>
  );
}

const PROGRAMS = {
  claude: { label: "Claude Code", lang: "bash", text: (url: string) => `claude mcp add --transport http vigie ${url}` },
  cursor: { label: "Cursor", lang: "json", text: (url: string) => JSON.stringify({ mcpServers: { vigie: { url } } }, null, 2) },
  codex: { label: "Codex", lang: "bash", text: (url: string) => `codex mcp add vigie --url ${url}` },
  other: { label: "Another", lang: "json", text: (url: string) => JSON.stringify({ mcpServers: { vigie: { type: "http", url } } }, null, 2) },
} as const;
type Program = keyof typeof PROGRAMS;
const CHOICES = (Object.keys(PROGRAMS) as Program[]).map((value) => ({ value, label: PROGRAMS[value].label }));

/** The agent opens a browser the first time, so there is no key to carry. */
export function ConnectAgent({ url, onClose }: { url: string; onClose: () => void }) {
  const [program, setProgram] = useState<Program>("claude");
  const { lang, text } = PROGRAMS[program];
  return (
    <ReadDialog title="Connect an agent" onClose={onClose} actions={<CopyButton kind="primary" text={text(url)}>Copy</CopyButton>}>
      <Select label="Agent" options={CHOICES} value={program} onChange={setProgram} />
      <div className={css.shown}><span>{program === "cursor" ? "In ~/.cursor/mcp.json" : lang === "bash" ? "In a terminal" : "In its settings"}</span><div className={css.code}><Code lang={lang}>{text(url)}</Code></div></div>
    </ReadDialog>
  );
}

/** What it wants to do. Its reason has a place of its own. */
export const wishOf = (asked: Pick<Approval, "change" | "arguments">) => wish(asked).says;
export const whyOf = (asked: Pick<Approval, "change" | "arguments">) => wish(asked).why;
