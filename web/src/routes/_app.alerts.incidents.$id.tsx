import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { IncidentPage } from "@server/api/incidents.ts";
import { incidentPageFn } from "@web/fns/alerts.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { FiredBefore } from "../alerts/blocks.tsx";
import { Cause, Errors, figuresOf, Hit, type IncidentPlan, PastLimit, incidentTag, MoreIncident, Timeline, TimelineWait, useIncidentActs, useIncidentPlan, Write } from "../alerts/incident.tsx";
import { dayOf, hourOf } from "../alerts/words.ts";
import { Answer, Avatar, Button, Figures, Hole, ObjectHeader, Sheet, Split, Tag } from "../kit/index.ts";
import { Team } from "../shell/team.tsx";
import { PageName } from "../shell/bar.tsx";
import { OrGone } from "../shell/gone.tsx";

export const Route = createFileRoute("/_app/alerts/incidents/$id")({ staticData: { tools: [] }, component: OneIncident });

/** What no incident can be called is asked as 0, which none is either: the server says it is gone. */
const numberOf = (id: string) => (Number.isSafeInteger(Number(id)) ? Number(id) : 0);

function OneIncident() {
  const { id } = Route.useParams();
  const asked = useFn(incidentPageFn, { id: numberOf(id) }, { refetchInterval: CHECKED });
  return (
    <OrGone error={asked.error} name="Incident" to="/alerts/incidents" all="All incidents">
      <PageName up={{ label: "Incidents", to: "/alerts/incidents" }}>{asked.data?.name ?? "Incident"}</PageName>
      <Answer of={asked} waiting={<Waiting />}>{(incident) => <Incident key={incident.id} incident={incident} />}</Answer>
    </OrGone>
  );
}

function Waiting() {
  const plan = useIncidentPlan(undefined);
  return (
    <>
      <ObjectHeader kind={plan.kind} tag={<Hole w={112} as="tag" />} owner={plan.owner && <Hole w={96} as="tag" />} menu="waits" actions={<>{Array.from({ length: plan.acts }, (_, i) => <Hole key={i} w={i ? 58 : 136} as="control" />)}</>} facts={<Figures waiting label="This incident" figures={plan.figures} />} />
      <Around plan={plan} />
    </>
  );
}

/** Under its figures: the same blocks at the same places, waiting or there. */
function Around({ plan, incident, acts }: { plan: IncidentPlan; incident?: IncidentPage; acts?: ReturnType<typeof useIncidentActs> }) {
  return (
    <Split label="Timeline" rail={<>{incident && acts ? <Timeline incident={incident} acts={acts} /> : <TimelineWait plan={plan} />}{plan.before && <FiredBefore caught={incident?.before} />}</>}>
      <Sheet>
        <Cause incident={incident} plan={plan} />
        {plan.past && <PastLimit incident={incident} plan={plan.past} />}
        {plan.errors && <Errors errors={incident?.errors} />}
        {plan.hit && <Hit incident={incident} plan={plan.hit} />}
      </Sheet>
    </Split>
  );
}

function Incident({ incident }: { incident: IncidentPage }) {
  const acts = useIncidentActs(incident);
  const plan = useIncidentPlan(incident);
  const [writes, setWrites] = useState(false);
  const ongoing = incident.to === null;
  const { owner, page } = incident;
  const takes = ongoing && !owner && acts.me !== undefined;
  return (
    <>
      <ObjectHeader
        kind={incident.kind}
        tone={ongoing ? "bad" : undefined}
        name={incident.name}
        tag={<><Tag tone={ongoing ? undefined : "quiet"}>{incidentTag(incident)}</Tag><Team team={incident.team} /></>}
        owner={owner ? <><Avatar name={owner} />{owner}</> : undefined}
        menu={<MoreIncident incident={incident} acts={acts} />}
        actions={
          <>
            {(ongoing || page.said) && <Button kind={ongoing && !takes ? "primary" : undefined} onClick={() => setWrites(true)}>{page.said && !page.said.over ? "Write an update" : "Write to customers"}</Button>}
            {takes && <Button kind="primary" working={acts.working} onClick={() => acts.give(acts.me!)}>Take it</Button>}
          </>
        }
        facts={<Figures label="This incident" figures={figuresOf(incident)} />}
      >
        {incident.quietUntil ? `quiet until ${hourOf(incident.quietUntil)}` : ongoing ? undefined : `${dayOf(incident.from)}, ${hourOf(incident.from)}`}
      </ObjectHeader>
      <Around plan={plan} incident={incident} acts={acts} />
      {writes && <Write incident={incident} onClose={() => setWrites(false)} />}
    </>
  );
}
