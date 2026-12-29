import type { IncidentPage } from "@server/api/incidents.ts";
import { incidentPageFn } from "@web/fns/alerts.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { ago } from "@web/lib/say.ts";
import { Answer, Avatar, Button, ButtonLink, Figures, Hole, ObjectHeader, Sheet, Tag, usePlan, Within } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import { BehindBlock, type BehindPlan, behindPlan, Course, COURSE_FIGURES, courseLasts, type CoursePlan, coursePlan, standing } from "./behind.tsx";
import type { Fired } from "./fired.ts";
import { incidentTag, MoreIncident, Timeline, TimelineWait, useIncidentActs } from "./incident.tsx";

type Plan = { course: CoursePlan | null; behind: BehindPlan; told: number; isLong: boolean; isMine: boolean };
const FIRST: Plan = { course: { title: "", strip: true }, behind: { title: "Linked issue", rows: 1, hit: true, parts: "Errors by issue", list: null, acts: 0 }, told: 4, isLong: false, isMine: false };
/** As many moments as stand beside what is behind it. */
const FEW = 4;
/** With the strip under it, and without. */
const [TALL, LOW] = [354, 300];

/** An alert that fired, read beside the list: the time that is not over, or else the last one. */
export function Reading({ of }: { of: Fired | undefined }) {
  const id = of && (of.open ?? of.all[0]!).id;
  return id === undefined ? <Waits of={of} /> : <Read key={id} of={of!} id={id} />;
}
function Read({ of, id }: { of: Fired; id: number }) {
  const asked = useFn(incidentPageFn, { id }, { refetchInterval: CHECKED });
  return <Answer of={asked} waiting={<Waits of={of} />}>{(incident) => <Now incident={incident} />}</Answer>;
}
/** Its plan is not the one of the page of an incident: the two are seldom opened on the same one. */
const useReading = (incident?: IncidentPage) => usePlan<Plan>("the incident that is read", incident && { course: coursePlan(incident), behind: behindPlan(incident), told: Math.min(FEW, incident.happened.length) + Number(incident.to === null), isLong: incident.happened.length > FEW, isMine: incident.to !== null || incident.owner !== null }, FIRST);

function Waits({ of }: { of: Fired | undefined }) {
  const plan = useReading();
  return (
    <>
      <ObjectHeader kind={of?.kind ?? "alert"} tone={of?.open ? "bad" : undefined} name={of?.name} tag={<Hole w={88} as="tag" />} menu="waits" actions={<><Hole w={88} as="control" />{!plan.isMine && <Hole w={64} as="control" />}</>} facts={<><Figures waiting label="This incident" figures={COURSE_FIGURES} /><Measured plan={plan.course} /></>} />
      <Around plan={plan} />
    </>
  );
}

function Now({ incident }: { incident: IncidentPage }) {
  const acts = useIncidentActs(incident);
  const plan = useReading(incident);
  const { owner, to } = incident;
  return (
    <>
      <ObjectHeader
        kind={incident.kind}
        tone={to === null ? "bad" : undefined}
        name={incident.name}
        tag={<Tag tone={to === null ? undefined : "quiet"}>{to === null ? incidentTag(incident) : `Resolved ${ago(to)}`}</Tag>}
        owner={owner ? <><Avatar name={owner} />{owner}</> : undefined}
        menu={<MoreIncident incident={incident} acts={acts} isBeside />}
        actions={<><ButtonLink render={<Go to={`/alerts/${incident.alert}`} />}>Open alert</ButtonLink>{to === null && !owner && acts.me && <Button kind="primary" working={acts.working} onClick={() => acts.give(acts.me!)}>Take it</Button>}</>}
        facts={<><Figures label="This incident" figures={standing(incident)} /><Measured plan={plan.course} incident={incident} /></>}
      />
      <Around plan={plan} incident={incident} acts={acts} />
    </>
  );
}

const Measured = ({ plan, incident }: { plan: CoursePlan | null; incident?: IncidentPage }) => plan && <Within title={plan.title || "Measured"} meta={incident ? courseLasts(incident) : <Hole w={24} />}><Course incident={incident} plan={plan} height={plan.strip ? TALL : LOW} /></Within>;

function Around({ plan, incident, acts }: { plan: Plan; incident?: IncidentPage; acts?: ReturnType<typeof useIncidentActs> }) {
  return (
    <Sheet fills>
      <BehindBlock span={7} incident={incident} plan={plan.behind} />
      {incident && acts ? <Timeline span={5} incident={incident} acts={acts} few={FEW} /> : <TimelineWait span={5} plan={plan} isShort />}
    </Sheet>
  );
}
