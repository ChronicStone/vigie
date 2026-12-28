import type { IncidentPage } from "@server/api/incidents.ts";
import { incidentPageFn } from "@web/fns/alerts.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import * as say from "@web/lib/say.ts";
import { Answer, Avatar, Button, ButtonLink, Figures, Hole, Ident, ObjectHeader, Sheet, Tag, usePlan } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import { Team } from "../shell/team.tsx";
import type { Fired } from "./fired.ts";
import { Times, When } from "./fired.tsx";
import { Cause, Errors, figuresOf, Hit, type IncidentPlan, incidentTag, MoreIncident, Timeline, TimelineWait, useIncidentActs, useIncidentPlan } from "./incident.tsx";
import { count, lasts } from "./words.ts";

/** Its plan is not the one of the page of an incident: the two are seldom opened on the same one. */
const HERE = "the incident that is read";
/** An alert that fired, read beside the list: the time that is not over, or else what all of them were. Without it, the last kind of the two waits. */
export function Reading({ of }: { of: Fired | undefined }) {
  const isOpen = usePlan("reading an incident", of && of.open !== null, true);
  if (!of) return isOpen ? <Waits of={of} /> : <Over of={of} />;
  return of.open ? <Firing key={of.open.id} of={of} id={of.open.id} /> : <Over key={of.alert} of={of} />;
}

function Firing({ of, id }: { of: Fired; id: number }) {
  const asked = useFn(incidentPageFn, { id }, { refetchInterval: CHECKED });
  return <Answer of={asked} waiting={<Waits of={of} />}>{(incident) => <Now of={of} incident={incident} />}</Answer>;
}

function Waits({ of }: { of: Fired | undefined }) {
  const plan = useIncidentPlan(undefined, HERE);
  return (
    <>
      <ObjectHeader kind={of?.kind ?? plan.kind} tone={of && "bad"} name={of?.name} tag={<Hole w={88} as="tag" />} menu="waits" actions={Array.from({ length: plan.acts }, (_, nth) => <Hole key={nth} w={56} as="control" />)} facts={<Figures waiting label="This incident" figures={plan.figures} />} />
      <Around of={of} plan={plan} />
    </>
  );
}

function Now({ of, incident }: { of: Fired; incident: IncidentPage }) {
  const acts = useIncidentActs(incident);
  const plan = useIncidentPlan(incident, HERE);
  const { owner } = incident;
  return (
    <>
      <ObjectHeader
        kind={incident.kind}
        tone="bad"
        name={incident.name}
        tag={<><Tag>{incidentTag(incident)}</Tag><Team team={incident.team} /></>}
        owner={owner ? <><Avatar name={owner} />{owner}</> : undefined}
        menu={<MoreIncident incident={incident} acts={acts} />}
        actions={<><ButtonLink render={<Go to={`/alerts/incidents/${incident.id}`} />}>Open</ButtonLink>{!owner && acts.me && <Button kind="primary" working={acts.working} onClick={() => acts.give(acts.me!)}>Take it</Button>}</>}
        facts={<Figures label="This incident" figures={figuresOf(incident)} />}
      />
      <Around of={of} plan={plan} incident={incident} acts={acts} />
    </>
  );
}

/** What it measures, then what is behind it beside what was done, then every other time. */
function Around({ of, plan, incident, acts }: { of: Fired | undefined; plan: IncidentPlan; incident?: IncidentPage; acts?: ReturnType<typeof useIncidentActs> }) {
  const behind = plan.errors ? <Errors span={7} errors={incident?.errors} /> : plan.hit && <Hit span={7} incident={incident} plan={plan.hit} />;
  return (
    <Sheet>
      <Cause incident={incident} plan={plan} />
      {behind || <When span={7} of={of} />}
      {incident && acts ? <Timeline span={5} incident={incident} acts={acts} of={HERE} /> : <TimelineWait span={5} plan={plan} of={HERE} />}
      {behind && <When of={of} />}
      <Times of={of} />
    </Sheet>
  );
}

const FACTS = [["last", "Last"], ["longest", "Longest"], ["lasted", "In all"], ["acted", "Acted on"]] as const;
/** It does not fire any more: when it did, how long, and whether anybody did something about it. */
function Over({ of }: { of: Fired | undefined }) {
  const said = of && { last: say.read(say.ago(of.last)), longest: say.read(lasts(Math.max(...of.all.map(({ from, to }) => (to ?? from) - from)))), lasted: say.read(lasts(of.lasted)), acted: { value: count(of.acted), note: `of ${say.times(of.all.length, "time")}` } };
  return (
    <>
      <ObjectHeader kind={of?.kind ?? "alert"} name={of?.name} tag={<Tag tone="quiet">Resolved</Tag>} actions={of ? <ButtonLink render={<Go to={`/alerts/${of.alert}`} />}>Open alert</ButtonLink> : <Hole w={88} as="control" />} facts={said ? <Figures label="This alert" figures={FACTS.map(([id, label]) => ({ id, label, ...said[id] }))} /> : <Figures waiting label="This alert" figures={FACTS.map(([id, label]) => ({ id, label }))} />}>
        {of && (of.mono ? <Ident>{of.watches}</Ident> : of.watches)}
      </ObjectHeader>
      <Sheet>
        <When of={of} />
        <Times of={of} />
      </Sheet>
    </>
  );
}
