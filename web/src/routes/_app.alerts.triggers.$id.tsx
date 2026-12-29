import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { SessionRow, TriggerRow } from "@server/api/triggers.ts";
import { removeTriggerFn, saveTriggerFn, triggerChoicesFn, triggersFn } from "@web/fns/triggers.ts";
import { useFn } from "@web/lib/api.ts";
import { Rename } from "../alerts/act.tsx";
import { Answer, Button, ButtonLink, Confirm, Empty, IconButton, Menu, MenuItem, Tag, refuse } from "../kit/index.ts";
import { useDo } from "../settings/again.tsx";
import { BarLeave, BarTools, PageName } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { agentOf, type Choices, type Draft, Editor, EditorWait, isForNobody } from "../triggers/editor.tsx";
import { LIST } from "../triggers/words.ts";

export const Route = createFileRoute("/_app/alerts/triggers/$id")({ staticData: { tools: [] }, component: TriggerPage });

function TriggerPage() {
  const { id } = Route.useParams();
  const asked = useFn(triggersFn, undefined as never);
  const choices = useFn(triggerChoicesFn, undefined as never, { staleTime: 60_000 });
  const trigger = asked.data?.triggers.find((one) => one.id === id);
  return (
    <>
      <PageName up={LIST}>{trigger?.name ?? "Trigger"}</PageName>
      <Answer of={asked.data ? choices : asked} waiting={<EditorWait of="saved" />}>{() => (!trigger ? <Empty kind="bell" action={<ButtonLink render={<Go to="/alerts/triggers" />}>All triggers</ButtonLink>}>This trigger is gone</Empty> : choices.data && asked.data && <Kept key={id} trigger={trigger} sessions={asked.data.sessions.filter(({ by }) => by === id)} choices={choices.data} may={asked.data.mayChange} />)}</Answer>
    </>
  );
}

function Kept({ trigger, sessions, choices, may }: { trigger: TriggerRow; sessions: SessionRow[]; choices: Choices; may: { people: boolean; agents: boolean } }) {
  const go = useGo();
  const { id, name, from, on } = trigger;
  const saved: Draft = { when: trigger.when, only: trigger.only, tells: trigger.tells, aDay: trigger.limits?.aDay ?? 3, rights: trigger.rights ?? { names: false, requeue: choices.mayAsk, edit: false } };
  // Nothing is changed until something is: a page left open keeps following what others save.
  const [own, setDraft] = useState<Draft | null>(null);
  const [asks, setAsks] = useState<"name" | "remove" | null>(null);
  const draft = own ?? saved;
  const save = useDo(saveTriggerFn);
  const [asksWhom, setAsksWhom] = useState(false);
  const remove = useDo(removeTriggerFn);
  useEffect(() => { if (save.wrong) refuse({ says: save.wrong }); }, [save.wrong]);
  const agent = agentOf(draft, choices);
  const mayChange = from !== "code" && (agent || trigger.limits ? may.agents : may.people);
  const moved = own !== null && JSON.stringify(own) !== JSON.stringify(saved);
  const keep = (as: string, then?: () => void) => save.run({ id, name: as, when: draft.when, only: draft.only, tells: draft.tells, limits: agent ? { aDay: draft.aDay } : null, rights: agent ? draft.rights : null }, () => { setDraft(null); then?.(); });
  return (
    <>
      <BarTools>
        {from === "code" ? <Tag tone="quiet">In code</Tag> : (
          <>
            {trigger.at && <ButtonLink render={<Go to={trigger.at} />}>Open alert</ButtonLink>}
            {from === "app" && mayChange && <Menu align="end" trigger={<IconButton icon="more" label="More" />}><MenuItem onSelect={() => setAsks("name")}>Rename</MenuItem><MenuItem onSelect={() => setAsks("remove")}>Remove</MenuItem></Menu>}
            {moved && <BarLeave onPress={() => setDraft(null)} />}
            {mayChange && (moved || !on) && <Button kind="primary" working={save.working} onClick={() => (isForNobody(draft) ? setAsksWhom(true) : keep(name))}>{on ? "Save" : "Turn on"}</Button>}
          </>
        )}
      </BarTools>
      <Editor as="saved" draft={draft} saved={saved} sessions={sessions} change={setDraft} choices={choices} fixed={{ rule: from !== "app" || !mayChange, tells: !mayChange }} mayStart={may.agents} asksWhom={asksWhom} />
      {asks === "name" && <Rename name={name} onClose={() => setAsks(null)} onSave={(next) => keep(next.slice(0, 60), () => setAsks(null))} />}
      <Confirm open={asks === "remove"} onOpenChange={(next) => { if (!next) setAsks(null); }} title={`Remove ${name}?`} action="Remove" keep="Keep" working={remove.working} onConfirm={() => remove.run({ id }, () => go("/alerts/triggers"))}>{remove.wrong || "Its sessions stay."}</Confirm>
      {save.again}{remove.again}
    </>
  );
}
