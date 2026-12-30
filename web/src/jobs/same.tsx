import type { RunFile } from "@server/api/run-file.ts";
import type { RoadStep } from "@server/api/thing-file.ts";
import { thingFileFn } from "@web/fns/processes.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import { toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, Hole, Line, Lines, Named, State, usePlan } from "../kit/index.ts";

const STANDS: Record<RoadStep["state"], string> = { done: "Done", ended: "Ended", skipped: "Not needed", ahead: "Not yet", held: "Blocked", waiting: "Waiting", missing: "Waiting", running: "Running", failed: "Failed", scheduled: "Planned" };
const isWrong = ({ state, late }: RoadStep) => state === "held" || state === "failed" || late;
const isOver = ({ state }: RoadStep) => state === "done" || state === "ended" || state === "skipped";

/** What else is done for the same order, step by step, and where this run stands in it. It comes after the run, on the place it took last time. `waits`: the run itself is not there yet. */
export function SameThing({ run, waits }: { run?: RunFile; waits: boolean }) {
  const thing = run?.thing;
  const asked = useScoped(thingFileFn, { of: { entity: thing?.entity ?? "", id: thing?.id ?? "" } }, { enabled: Boolean(thing) });
  const road = asked.data?.road;
  const { steps } = usePlan("jobs of the same entity", asked.isError ? { steps: 0 } : asked.data && { steps: road?.steps.length ?? 0 }, { steps: 4 });
  if ((run ? !thing : !waits) || !steps) return null;
  return (
    <Block kind="steps" title={thing ? `Same ${thing.entity}` : <Hole w={96} />} meta={road && `${road.steps.filter(isOver).length} of ${road.steps.length} done`} actions={road && <ButtonLink render={<Go {...toOf({ is: "flow", id: road.process.id })} />}>Open flow</ButtonLink>}>
      <Lines label={`Same ${thing?.entity ?? "entity"}`} waiting={road ? false : steps}>
        {road?.steps.map((step, nth) => {
          const [isThis, isBad] = [step.run === run?.id, isWrong(step)];
          const line = { nth, name: <Named kind={isBad ? "lock" : "queue"} bad={isBad} done={step.state === "done"}><>{step.label}</></Named>, isOn: isThis, state: isBad ? <State tone="bad">{STANDS[step.state]}</State> : undefined, figure: isBad ? undefined : STANDS[step.state] };
          return step.run && !isThis ? <Line key={step.kind} {...line} to={{ is: "run", id: step.run }} /> : <Line key={step.kind} {...line} />;
        })}
      </Lines>
    </Block>
  );
}
