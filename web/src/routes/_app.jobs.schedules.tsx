import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { Schedule } from "@server/api/schedules.ts";
import { scheduleBoardFn } from "@web/fns/jobs.ts";
import { useAddress } from "@web/lib/address.ts";
import { useFn } from "@web/lib/api.ts";
import { z } from "@web/lib/search.ts";
import { usePresent } from "@web/lib/scope.ts";
import { typed } from "@web/lib/words.ts";
import { NewHeartbeatRail } from "../jobs/heartbeat.tsx";
import { ScheduleRail } from "../jobs/schedule.tsx";
import { inGroups, Schedules } from "../jobs/schedules.tsx";
import { Answer, Bar, Button, Empty, Field, Segmented, Split, Unmatched } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { useTyped } from "../shell/typed.ts";

const search = z.object({ q: typed, at: z.string().optional().catch(undefined), over: z.enum(["weeks"]).optional().catch(undefined) });
export const Route = createFileRoute("/_app/jobs/schedules")({ validateSearch: search, staticData: { tools: [] }, component: SchedulesPage });

function SchedulesPage() {
  const { at: { q = "", at, over }, step, set } = useAddress(Route);
  const { env, to } = usePresent();
  const [text, setText] = useTyped(q, "at");
  const day = new Date(to).setHours(0, 0, 0, 0);
  const [slim, narrow] = [useSlim(), useNarrow()];
  const [open, setOpen] = useState(at !== undefined);
  const asked = useFn(scheduleBoardFn, { env, to, day });
  const show = (id: string | undefined) => { set({ at: id }); setOpen(id !== undefined); };
  const add = <Button onClick={() => show("new")}>New heartbeat</Button>;
  const page = (schedules?: Schedule[], /** Under what says there is none, which has the button. */ still = false) => {
    const rows = schedules && inGroups(schedules.filter(({ name }) => name.toLowerCase().includes(text.trim().toLowerCase())));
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
          empty={text ? <Unmatched text={text} onClear={() => setText("")} /> : undefined}
        >
          <Bar end={<>{!narrow && <Segmented label="Over" value={over ?? "day"} onChange={(next) => step({ over: next === "weeks" ? "weeks" : undefined })} options={[{ value: "day", label: "Today" }, { value: "weeks", label: "2 weeks" }]} />}{!still && add}</>}>
            <Field label="Find a schedule" hideLabel icon="search" type="search" placeholder="Find a schedule" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
          </Bar>
        </Schedules>
      </Split>
    );
  };
  return (
    <Answer of={asked} waiting={page()}>
      {({ schedules }) => (schedules.length || open ? page(schedules) : <Empty kind="clock" behind={page(undefined, true)} action={add}>Nothing starts on a clock yet</Empty>)}
    </Answer>
  );
}
