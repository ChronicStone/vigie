import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "@web/lib/search.ts";
import { saveTriggerFn, triggerChoicesFn, triggersFn } from "@web/fns/triggers.ts";
import { useFn } from "@web/lib/api.ts";
import { Answer, Button, Hole, refuse } from "../kit/index.ts";
import { useDo } from "../settings/again.tsx";
import { BarLeave, BarTools, PageName } from "../shell/bar.tsx";
import { useGo } from "../shell/go.tsx";
import { agentOf, type Choices, type Draft, Editor, EditorWait, isForNobody } from "../triggers/editor.tsx";
import { LIST, nameOf } from "../triggers/words.ts";

const draftIn = z.custom<Draft>((value) => typeof value === "object" && value !== null && typeof (value as Draft).when === "string" && typeof (value as Draft).only === "object" && typeof (value as Draft).aDay === "number" && typeof (value as Draft).rights === "object");
const search = z.object({ draft: draftIn.optional().catch(undefined), /** Made from the page of an alert. */ alert: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/alerts/triggers/new")({ staticData: { tools: [] }, validateSearch: search, component: NewTrigger });

function NewTrigger() {
  const asked = useFn(triggerChoicesFn, undefined as never, { staleTime: 60_000 });
  const may = useFn(triggersFn, undefined as never).data?.mayChange;
  return (
    <>
      <PageName up={LIST}>New</PageName>
      <Answer of={asked} waiting={<><BarTools><BarLeave to="/alerts/triggers" /><Hole w={74} as="control" /></BarTools><EditorWait of="new" /></>}>{(choices) => <Making choices={choices} mayStart={may?.agents ?? false} />}</Answer>
    </>
  );
}

function first({ agents, mayAsk }: Choices, alert: string | undefined, mayStart: boolean): Draft {
  const agent = mayStart && (agents.find(({ heard }) => heard) ?? agents[0]);
  return { when: alert ? "alert.fired" : "issue.new", only: alert ? { alert } : { over: 5 }, tells: agent ? [agent.name] : null, aDay: 3, rights: { names: false, requeue: mayAsk, edit: false } };
}

function Making({ choices, mayStart }: { choices: Choices; mayStart: boolean }) {
  const { draft: given, alert } = Route.useSearch();
  const navigate = Route.useNavigate();
  const go = useGo();
  const [own, setDraft] = useState<Draft | undefined>(given);
  const draft = own ?? first(choices, alert, mayStart);
  const save = useDo(saveTriggerFn);
  const [asksWhom, setAsksWhom] = useState(false);
  // The address holds what is on the page, once the hand rests: it can be sent, and a reload loses nothing.
  useEffect(() => {
    if (!own) return;
    const wait = setTimeout(() => void navigate({ to: ".", replace: true, search: (now) => ({ ...now, alert: undefined, draft: own }) }), 400);
    return () => clearTimeout(wait);
  }, [own, navigate]);
  useEffect(() => { if (save.wrong) refuse({ says: save.wrong }); }, [save.wrong]);
  const agent = agentOf(draft, choices);
  const { when, only, tells, aDay, rights } = draft;
  const name = nameOf(when, only, choices.alerts.find(({ id }) => id === only.alert)?.name);
  return (
    <>
      <BarTools><BarLeave to="/alerts/triggers" /><Button kind="primary" working={save.working} onClick={() => (isForNobody(draft) ? setAsksWhom(true) : save.run({ name: name.slice(0, 60), when, only, tells, limits: agent ? { aDay } : null, rights: agent ? rights : null }, () => go("/alerts/triggers")))}>Turn on</Button></BarTools>
      <Editor as="new" draft={draft} change={setDraft} choices={choices} mayStart={mayStart} asksWhom={asksWhom} />
      {save.again}
    </>
  );
}
