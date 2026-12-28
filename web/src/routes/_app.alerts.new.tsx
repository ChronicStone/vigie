import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { AlertRule } from "@sdk";
import { createAlertFn } from "@web/fns/reliability.ts";
import { askForFn } from "@web/fns/explore-page.ts";
import { useAct, useFn } from "@web/lib/api.ts";
import { z } from "@web/lib/search.ts";
import { useScope } from "@web/lib/scope.ts";
import { Rename } from "../alerts/act.tsx";
import { Cells } from "../alerts/cells.tsx";
import { finished, missing, useEditing } from "../alerts/editing.ts";
import { nameOf, ruleOn, settled, united } from "../alerts/limit.ts";
import { AlertBody } from "../alerts/page.tsx";
import { askInAddress } from "../question/address.ts";
import { familyOf } from "../alerts/rule.ts";
import { codeOf, plainName, slug } from "../alerts/written.ts";
import { useStarts } from "../alerts/then.tsx";
import { useTrial } from "../alerts/trial.ts";
import { useWatched, Watches } from "../alerts/watches.tsx";
import { Button, ButtonLink, copyText, MenuItem, toast } from "../kit/index.ts";
import { BarMenu, BarTools, PageName } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { refused, sayRefused } from "../shell/refused.ts";

const ruleIn = z.custom<AlertRule>((value) => typeof value === "object" && value !== null && typeof (value as AlertRule).window === "string" && typeof (value as AlertRule).when?.source === "string");
const word = z.string().optional().catch(undefined);
const search = z.object({
  /** The alert itself, as it is on the page. */
  rule: ruleIn.optional().catch(undefined), name: word,
  /** Or what it is on: a question, a route, or what Explore calls it. */
  ask: askInAddress.optional().catch(undefined),
  method: word, route: word, show: word, only: z.record(z.string(), z.string()).optional().catch(undefined),
});
export const Route = createFileRoute("/_app/alerts/new")({ staticData: { tools: [] }, validateSearch: search, component: NewAlert });

const FAILS = { share: { status: { atLeast: 500 } } } as const;
function NewAlert() {
  const from = Route.useSearch();
  const navigate = Route.useNavigate();
  const go = useGo();
  const { from: start, to } = useScope();
  const env = useWatched();
  const [draft, setDraft] = useState<AlertRule | null>(null);
  const [named, setNamed] = useState(from.name);
  const [asks, setAsks] = useState(false);
  // A link says what Explore calls it, and an older one the words of a first version: both are read once.
  const [first] = useState(from);
  const shown = useFn(askForFn, { env, from: start, to, show: first.show ?? "", only: first.only }, { enabled: !first.rule && first.show !== undefined, staleTime: Infinity }).data;
  const older = useTrial(first.rule && isOlder(first.rule) ? first.rule : undefined);
  const given = first.rule ? (isOlder(first.rule) ? (older.asks ?? (older.curve ? first.rule : undefined)) : first.rule) : first.ask ? ruleOn(first.ask) : first.show ? shown && ruleOn(shown) : ruleOn({ from: "all:requests", ...(first.method && first.route && { where: [{ method: first.method, route: first.route }] }), measure: FAILS });
  const asked = draft ?? given;
  const { trial, choice, agents, ...editing } = useEditing({ rule: asked, tell: (notify) => rule && setDraft({ ...rule, notify }) });
  // A link gives a question: in what its number is said, only the catalog knows.
  const rule = asked && choice && !draft && !first.rule ? united(asked, choice) : asked;
  const create = useAct(createAlertFn);
  const startAgents = useStarts();
  const name = named ?? (rule ? (choice ? nameOf(rule, choice, trial.line) : plainName(rule)) : "New alert");
  // The address holds what is on the page, once the hand rests: it can be sent, and a reload loses nothing.
  useEffect(() => {
    if (!draft && !named) return;
    const wait = setTimeout(() => void navigate({ to: ".", replace: true, search: () => ({ rule, name: named }) }), 400);
    return () => clearTimeout(wait);
  }, [draft, rule, named, navigate]);
  const save = () => {
    if (!rule) return;
    const next = finished(rule, trial.line, choice, name);
    const why = missing(next);
    if (why) return toast(why);
    create.mutate({ name, family: familyOf(next), rule: next }, { onError: refused, onSuccess: ({ id }) => { void startAgents(id, name, agents).catch((error: unknown) => sayRefused(error)); go(`/alerts/${id}`); } });
  };
  return (
    <>
      <PageName>{name}</PageName>
      <BarTools>
        <Watches />
        <BarMenu><MenuItem onSelect={() => setAsks(true)}>Rename</MenuItem><MenuItem onSelect={() => rule && copyText(codeOf(slug(name), name, settled(rule, trial.line)))}>Copy as code</MenuItem></BarMenu>
        <ButtonLink render={<Go to="/alerts" />}>Cancel</ButtonLink>
        <Button kind="primary" working={create.isPending} onClick={save}>Turn on</Button>
      </BarTools>
      <Cells rule={rule} change={setDraft} line={trial.line} name={name} {...editing} />
      <AlertBody rule={rule} change={setDraft} trial={trial} name={name} metrics={editing.metrics} tells={editing.tells} setQuiet={(quiet) => rule && setDraft({ ...rule, quiet })} />
      {asks && <Rename name={name} onClose={() => setAsks(false)} onSave={(next) => { setNamed(next); setAsks(false); }} />}
    </>
  );
}
/** Written by a first version, in words that only the server can say again. */
const isOlder = ({ when: { source } }: AlertRule) => !["question", "budget", "address", "late", "sql", "new-error", "oldest-due"].includes(source);
