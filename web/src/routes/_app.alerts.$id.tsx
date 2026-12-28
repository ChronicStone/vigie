import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { AlertRule } from "@sdk";
import type { AlertPage } from "@server/api/alerts.ts";
import { alertPageFn } from "@web/fns/alerts.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { clock, length } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { MoreActs, useAlertActs } from "../alerts/act.tsx";
import { watchedBy } from "../alerts/watched.ts";
import { Unread } from "../alerts/blocks.tsx";
import { Cells, CellsWait } from "../alerts/cells.tsx";
import { finished, useEditing } from "../alerts/editing.ts";
import { settled } from "../alerts/limit.ts";
import { AlertBody, isMeasured } from "../alerts/page.tsx";
import { codeOf } from "../alerts/written.ts";
import { useTelling } from "../alerts/then.tsx";
import { NOT_YET } from "../alerts/trial.ts";
import { Watches } from "../alerts/watches.tsx";
import { Answer, Button, ButtonLink, CopyButton, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarLeave, BarSpare, BarTools, PageName } from "../shell/bar.tsx";
import { Go } from "../shell/go.tsx";
import { OrGone } from "../shell/gone.tsx";
import { Team } from "../shell/team.tsx";
import { refused } from "../shell/refused.ts";

export const Route = createFileRoute("/_app/alerts/$id")({ staticData: { tools: [] }, component: OneAlert });

const nothing = () => {};
function OneAlert() {
  const { id } = Route.useParams();
  const asked = useFn(alertPageFn, { id }, { refetchInterval: CHECKED });
  const { unread } = usePlan("an alert read", asked.data && { unread: asked.data.error === null || asked.data.silent !== null ? null : asked.data.unchecked ? "never" as const : "later" as const }, { unread: null });
  const waiting = <><CellsWait />{unread && <Unread isKnownLater={unread === "later"} />}<AlertBody rule={undefined} change={nothing} trial={NOT_YET} name="" metrics={undefined} tells={{ ones: undefined, names: [] }} setQuiet={nothing} /></>;
  return <OrGone error={asked.error} name={id} to="/alerts" all="All alerts"><Answer of={asked} waiting={waiting}>{(alert) => <Alert key={alert.id} alert={alert} />}</Answer></OrGone>;
}

function Alert({ alert }: { alert: AlertPage }) {
  const acts = useAlertActs(alert);
  const telling = useTelling(alert);
  const kept = alert.asks ?? alert.rule;
  // Nothing is changed until something is: a page left open keeps following what others save.
  const [draft, setDraft] = useState<AlertRule | null>(null);
  const rule = draft ?? kept;
  /** Whom it tells and when are kept at once, and leave what is being changed as it is. What code says is changed there. */
  const aside = (part: Pick<AlertRule, "notify" | "quiet">) => {
    if (alert.inCode) return setDraft({ ...rule, ...part });
    if (draft) setDraft({ ...draft, ...part });
    telling(part);
  };
  const { trial, choice, ...editing } = useEditing({ rule, saved: alert, tell: (notify) => aside({ notify }) });
  const isMoved = draft !== null && (alert.inCode ? JSON.stringify(draft) !== JSON.stringify(kept) : !isMeasured(kept, draft));
  const [slim, narrow, { open }] = [useSlim(), useNarrow(), alert];
  const code = () => codeOf(alert.id, alert.name, settled(rule, trial.line));
  const save = () => acts.update.mutate({ id: alert.id, rule: finished(rule, trial.line, choice, alert.name) }, { onSuccess: () => setDraft(null), onError: refused });
  const watched = watchedBy(alert);
  const tag = alert.paused ? "Paused" : alert.silent !== null ? "Not known" : open && slim ? "" : open ? length(Math.max(60_000, alert.now - open.from)) : alert.quietUntil ? `Quiet until ${clock(alert.quietUntil)}` : "";
  return (
    <>
      <PageName tag={tag}>{alert.name}</PageName>
      <BarTools>
        <Watches />
        <BarSpare><Team team={alert.team} /></BarSpare>
        <MoreActs alert={alert} acts={acts} code={code} opens={slim ? watched : null} />
        {watched && !slim && !isMoved && <ButtonLink render={<Go {...toOf(watched.of)} />}>{watched.says}</ButtonLink>}
        {isMoved && <BarLeave onPress={() => setDraft(null)} />}
        {isMoved ? (alert.inCode ? <CopyButton kind="primary" text={code()}>Copy the code</CopyButton> : <Button kind="primary" working={acts.saving} onClick={save}>Save</Button>)
          : alert.paused ? <Button kind="primary" working={acts.pausing} onClick={() => acts.pause(false)}>Start again</Button>
          : open && !narrow && <ButtonLink kind="primary" render={<Go {...toOf({ is: "incident", id: String(open.id) })} />}>{slim ? "Incident" : "Open incident"}</ButtonLink>}
      </BarTools>
      <Cells rule={rule} change={setDraft} line={trial.line} saved={alert} name={alert.name} {...editing} />
      {alert.error !== null && alert.silent === null && <Unread why={alert.error} isKnownLater={!alert.unchecked} />}
      <AlertBody rule={rule} change={setDraft} trial={trial} saved={alert} name={alert.name} metrics={editing.metrics} tells={editing.tells} setQuiet={(quiet) => aside({ quiet })} />
    </>
  );
}
