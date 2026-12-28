import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { AlertRule } from "@sdk";
import type { AlertPage } from "@server/api/alerts.ts";
import { alertPageFn } from "@web/fns/alerts.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { clock, length } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { type AlertActs, MoreActs, useAlertActs } from "../alerts/act.tsx";
import { watchedBy } from "../alerts/watched.ts";
import { Unread } from "../alerts/blocks.tsx";
import { Cells } from "../alerts/cells.tsx";
import { finished, useEditing } from "../alerts/editing.ts";
import { settled } from "../alerts/limit.ts";
import { AlertBody, isMeasured } from "../alerts/page.tsx";
import { codeOf } from "../alerts/written.ts";
import { useTelling } from "../alerts/then.tsx";
import { Watches } from "../alerts/watches.tsx";
import { Answer, Button, ButtonLink, CopyButton, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarLeave, BarSpare, BarTools, PageName } from "../shell/bar.tsx";
import { Go } from "../shell/go.tsx";
import { OrGone } from "../shell/gone.tsx";
import { Team } from "../shell/team.tsx";
import { refused } from "../shell/refused.ts";

export const Route = createFileRoute("/_app/alerts/$id")({ staticData: { tools: [] }, component: OneAlert });

function OneAlert() {
  const { id } = Route.useParams();
  const asked = useFn(alertPageFn, { id }, { refetchInterval: CHECKED });
  return <OrGone error={asked.error} name={id} to="/alerts" all="All alerts"><Answer of={asked} waiting={<Alert key={id} id={id} />}>{(alert) => <Alert key={id} id={id} alert={alert} />}</Answer></OrGone>;
}

/** The page of one alert, waiting or there: what stood while it waited is never drawn again. */
function Alert({ id, alert }: { id: string; alert?: AlertPage }) {
  const acts = useAlertActs({ id, open: alert?.open ?? null });
  const telling = useTelling(alert);
  const kept = alert && (alert.asks ?? alert.rule);
  // Nothing is changed until something is: a page left open keeps following what others save.
  const [draft, setDraft] = useState<AlertRule | null>(null);
  const rule = draft ?? kept;
  /** Whom it tells and when are kept at once, and leave what is being changed as it is. What code says is changed there. */
  const aside = (part: Pick<AlertRule, "notify" | "quiet">) => {
    if (!alert || !rule) return;
    if (alert.inCode) return setDraft({ ...rule, ...part });
    if (draft) setDraft({ ...draft, ...part });
    telling(part);
  };
  const { trial, choice, ...editing } = useEditing({ rule, saved: alert, tell: (notify) => aside({ notify }) });
  const { unread } = usePlan("an alert read", alert && { unread: alert.error === null || alert.silent !== null ? null : alert.unchecked ? "never" as const : "later" as const }, { unread: null });
  return (
    <>
      {alert && rule && kept && <AlertBar alert={alert} acts={acts} rule={rule} isMoved={draft !== null && (alert.inCode ? JSON.stringify(draft) !== JSON.stringify(kept) : !isMeasured(kept, draft))} leave={() => setDraft(null)} line={trial.line} finish={() => finished(rule, trial.line, choice, alert.name)} />}
      <Cells rule={rule} change={setDraft} line={trial.line} saved={alert} name={alert?.name ?? ""} {...editing} />
      {unread && <Unread why={alert?.error} isKnownLater={unread === "later"} />}
      <AlertBody rule={rule} change={setDraft} trial={trial} saved={alert} name={alert?.name ?? ""} metrics={editing.metrics} tells={editing.tells} setQuiet={(quiet) => aside({ quiet })} />
    </>
  );
}

/** Its name, how it stands, and what is done to it. `isMoved`: something is changed, and not kept yet. */
function AlertBar({ alert, acts, rule, isMoved, leave, line, finish }: { alert: AlertPage; acts: AlertActs; rule: AlertRule; isMoved: boolean; leave: () => void; line: number | null; /** As it is kept. */ finish: () => AlertRule }) {
  const [slim, narrow, { open }] = [useSlim(), useNarrow(), alert];
  const code = () => codeOf(alert.id, alert.name, settled(rule, line));
  const save = () => acts.update.mutate({ id: alert.id, rule: finish() }, { onSuccess: leave, onError: refused });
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
        {isMoved && <BarLeave onPress={leave} />}
        {isMoved ? (alert.inCode ? <CopyButton kind="primary" text={code()}>Copy the code</CopyButton> : <Button kind="primary" working={acts.saving} onClick={save}>Save</Button>)
          : alert.paused ? <Button kind="primary" working={acts.pausing} onClick={() => acts.pause(false)}>Start again</Button>
          : open && !narrow && <ButtonLink kind="primary" render={<Go {...toOf({ is: "incident", id: String(open.id) })} />}>{slim ? "Incident" : "Open incident"}</ButtonLink>}
      </BarTools>
    </>
  );
}
