import type { AlertRule } from "@sdk";
import type { AlertPage } from "@server/api/alerts.ts";
import { alertTargetsFn, updateAlertFn } from "@web/fns/alerts.ts";
import { saveTriggerFn, triggerChoicesFn, turnTriggerFn } from "@web/fns/triggers.ts";
import { useAct, useFn } from "@web/lib/api.ts";
import { count } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, Empty, type Kind, Line, Lines, Named, State, Switch, toast, Tooltip, usePlan } from "../kit/index.ts";
import css from "./alerts.module.css";
import { useShellData } from "../shell/data.ts";
import { Go } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";

type Channel = AlertPage["channels"][number];
/** One it can tell, or start: on, off, or turned on somewhere else. */
type One = { name: string; kind: Kind; isOn: boolean; /** Why the last message did not leave. */ refused?: string; /** Another trigger decides: it is changed there. */ by?: string; turn?: (on: boolean) => void };
export type Then = { ones: readonly One[] | undefined; /** Names of those that are on. */ names: readonly string[] };

const NONE: readonly never[] = [];
const agentTrigger = (alert: string, name: string, agent: string) => ({ name: name.slice(0, 60), when: "alert.fired" as const, only: { alert }, tells: [agent], limits: { aDay: 3 }, rights: { names: false, requeue: false, edit: false } });

/** Whom an alert tells and which agents it starts. `agents`: those of one that is not saved yet, started once it is. */
export function useThen({ rule, change, saved, agents, setAgents }: { rule: AlertRule | undefined; /** Tells others: at once when it is saved, with the rest while it is not. */ change: (notify: string[] | undefined) => void; saved?: AlertPage; agents: readonly string[]; setAgents: (next: readonly string[]) => void }): Then {
  const targets = useFn(alertTargetsFn, undefined, { staleTime: 60_000, enabled: saved === undefined && rule !== undefined }).data;
  const choices = useFn(triggerChoicesFn, undefined, { staleTime: 60_000 }).data;
  const mayStart = useShellData().data?.me.may.includes("project:manage") ?? false;
  const [save, turn] = [useAct(saveTriggerFn), useAct(turnTriggerFn)];
  const channels = saved?.channels ?? targets?.channels;
  if (!rule || !channels) return { ones: undefined, names: NONE };
  const told = { onError: refused };
  const people = tellsOf(rule, channels, saved);
  const starts = saved?.starts ?? NONE;
  const ones: One[] = [
    ...channels.map((channel): One => ({
      name: channel.name, kind: kindOf(channel), isOn: people.own.includes(channel.name) || people.others.includes(channel.name),
      refused: saved?.unreached.find(({ channel: one }) => one === channel.name)?.error,
      ...(people.others.includes(channel.name) && !people.own.includes(channel.name) ? { by: "By a trigger" } : { turn: (on) => {
        const next = on ? [...people.own, channel.name] : people.own.filter((name) => name !== channel.name);
        // An alert that names nobody tells everybody.
        if (!next.length) return toast("The last one stays on. Pause the alert instead.");
        change(next.length === channels.length ? undefined : next);
      } }),
    })),
    ...(choices?.agents ?? NONE).map(({ name }): One => {
      const mine = starts.find((start) => start.agent === name && !start.every);
      const any = starts.find((start) => start.agent === name && start.every && start.on);
      if (any && !mine?.on) return { name, kind: "agent", isOn: true, by: any.id };
      const isOn = saved ? (mine?.on ?? false) : agents.includes(name);
      const set = (on: boolean) => (!saved ? setAgents(on ? [...agents, name] : agents.filter((one) => one !== name)) : mine ? turn.mutate({ id: mine.id, on }, told) : save.mutate(agentTrigger(saved.id, saved.name, name), told));
      return { name, kind: "agent", isOn, ...(mayStart && { turn: set }) };
    }),
  ];
  return { ones, names: ones.filter(({ isOn }) => isOn).map(({ name }) => name) };
}
export const kindOf = ({ kind }: { kind: string | null }): One["kind"] => (/^e-?mail$/i.test(kind ?? "") ? "mail" : /^webhook$/i.test(kind ?? "") ? "provider" : "message");
/** Those it names, or all of them: a name that is gone tells everybody rather than nobody. `others`: those another trigger tells. */
function tellsOf({ notify }: AlertRule, channels: readonly Channel[], saved?: AlertPage) {
  const chosen = new Set([notify ?? []].flat());
  const all = channels.map(({ name }) => name);
  const some = all.filter((name) => chosen.has(name));
  return { own: some.length ? some : !saved || saved.tellsAll || notify !== undefined ? all : [], others: saved?.told ?? [] };
}
/** The agents of an alert that was just made. */
export function useStarts() {
  const save = useAct(saveTriggerFn);
  return (alert: string, name: string, agents: readonly string[]) => Promise.all(agents.map((agent) => save.mutateAsync(agentTrigger(alert, name, agent))));
}
/** The channels of an alert change nothing of what it measures: they are kept at once. */
export function useTelling(saved: AlertPage | undefined) {
  const update = useAct(updateAlertFn);
  return (part: Pick<AlertRule, "notify" | "quiet">) => saved && update.mutate({ id: saved.id, rule: { ...saved.rule, ...part } }, { onError: refused });
}

/** In its cell: whole names, then how many more. */
export const thenSaid = ({ ones, names }: Then, room = 2) => (!ones ? undefined : !names.length ? "Nobody" : names.length <= room ? names.join(", ") : `${names.slice(0, room - 1).join(", ")}, ${count(names.length - room + 1)} more`);

/** The same, and what did not reach one of them. */
export const thenIn = (of: Then) => { const [said, bad] = [thenSaid(of), of.ones?.some(({ isOn, refused }) => isOn && refused !== undefined)]; return said && bad ? <>{said} <State tone="bad">Not sent</State></> : said; };

/** Everyone it can tell, each with its switch. */
export function ThenLines({ of: { ones } }: { of: Then }) {
  const { some } = usePlan("whom an alert tells", ones && { some: ones.length > 0 }, { some: true });
  if (!ones && some) return <Lines label="Then" snug waiting />;
  if (!ones?.length) return <Empty>{ones ? "No channel yet" : "\u00a0"}</Empty>;
  return (
    <Lines label="Then" snug>
      {ones.map(({ name, kind, isOn, refused, by, turn }, nth) => (
        <Line
          key={`${kind} ${name}`}
          nth={nth}
          name={<span className={css.whom} data-off={!isOn || undefined}><Named kind={kind} bad={isOn && refused !== undefined}>{name}</Named></span>}
          note={by && kind !== "agent" ? by : undefined}
          state={refused && isOn ? <Tooltip content={refused}><span><State tone="bad">Not sent</State></span></Tooltip> : undefined}
          {...(by && kind === "agent" ? { figure: "Every alert", to: toOf({ is: "trigger", id: by }) } : { control: <Switch hideLabel on={isOn} disabled={!turn} onChange={(on) => turn?.(on)}>{name}</Switch> })}
        />
      ))}
    </Lines>
  );
}
export const ThenBlock = ({ of }: { of: Then }) => <Block kind="message" title="Then" actions={<ButtonLink render={<Go to="/settings/channels" />}>Add</ButtonLink>}><ThenLines of={of} /></Block>;
