import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { Schedule } from "@server/api/schedules.ts";
import { scheduleBoardFn } from "@web/fns/jobs.ts";
import { useAddress } from "@web/lib/address.ts";
import { useFn } from "@web/lib/api.ts";
import { z } from "@web/lib/search.ts";
import { useScope } from "@web/lib/scope.ts";
import { typed } from "@web/lib/words.ts";
import { NewHeartbeatRail } from "../jobs/heartbeat.tsx";
import { ScheduleRail } from "../jobs/schedule.tsx";
import { Schedules } from "../jobs/schedules.tsx";
import { Answer, Button, Empty, Segmented, Split, Unmatched } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";

const search = z.object({ q: typed, at: z.string().optional().catch(undefined), over: z.enum(["weeks"]).optional().catch(undefined) });
export const Route = createFileRoute("/_app/jobs/schedules")({ validateSearch: search, staticData: { tools: [] }, component: SchedulesPage });

function SchedulesPage() {
  const { at: { q = "", at, over }, step, set } = useAddress(Route);
  const { env, to } = useScope();
  const day = new Date(to).setHours(0, 0, 0, 0);
  const [slim, narrow] = [useSlim(), useNarrow()];
  const [open, setOpen] = useState(at !== undefined);
  const asked = useFn(scheduleBoardFn, { env, to, day });
  const show = (id: string | undefined) => { set({ at: id }); setOpen(id !== undefined); };
  const page = (schedules?: Schedule[]) => {
    const rows = schedules?.filter(({ name }) => name.toLowerCase().includes(q.trim().toLowerCase()));
    const one = rows?.find(({ id }) => id === at) ?? rows?.[0];
    const isNew = at === "new";
    return (
      <Split label="This schedule" open={open && (isNew || one !== undefined)} onClose={() => setOpen(false)} rail={isNew ? <NewHeartbeatRail env={env} onClose={() => show(undefined)} onMade={(id) => show(`beat:${id}`)} /> : rows && !one ? null : <ScheduleRail key={one?.id} schedule={one} now={to} day={day} />}>
        <Schedules
          asked={asked}
          rows={rows}
          now={to}
          day={day}
          weeks={over === "weeks"}
          selected={isNew || slim ? undefined : one?.id}
          onSelect={show}
          empty={q ? <Unmatched text={q} onClear={() => step({ q: undefined })} /> : <Empty kind="clock">Nothing starts on a clock yet</Empty>}
        />
      </Split>
    );
  };
  return (
    <>
      <BarTools>
        <Find what="Find a schedule" q={q} clears={["at"]} />
        {!narrow && <Segmented label="Over" value={over ?? "day"} onChange={(next) => step({ over: next === "weeks" ? "weeks" : undefined })} options={[{ value: "day", label: "Today" }, { value: "weeks", label: "2 weeks" }]} />}
        <Button onClick={() => show("new")}>New heartbeat</Button>
      </BarTools>
      <Answer of={asked} waiting={page()}>{({ schedules }) => page(schedules)}</Answer>
    </>
  );
}
