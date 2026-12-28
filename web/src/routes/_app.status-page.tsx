import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { StatusConfig, StatusDesk } from "@server/api/status.ts";
import { saveStatusConfigFn, statusDeskFn } from "@web/fns/reliability.ts";
import { CHECKED, useAct, useFn } from "@web/lib/api.ts";
import { Answer, Block, Hole, Split, usePlan } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { refused } from "../shell/refused.ts";
import { NotTold, NotToldWaits, PageButtons, ToldAlready, ToldWaits } from "../status/desk.tsx";
import { StatusPage } from "../status/page.tsx";
import { Parts } from "../status/parts.tsx";
import { FIRST, planOf } from "../status/plan.ts";
import css from "../status/status.module.css";

export const Route = createFileRoute("/_app/status-page")({ staticData: { tools: [] }, component: StatusPageDesk });

function StatusPageDesk() {
  const asked = useFn(statusDeskFn, undefined, { refetchInterval: CHECKED });
  return <Answer of={asked} waiting={<Desk />}>{(desk) => <Desk desk={desk} />}</Answer>;
}

function Desk({ desk }: { desk?: StatusDesk }) {
  // What was just changed, until the server has it.
  const [mine, setMine] = useState<StatusConfig | null>(null);
  const keep = useAct(saveStatusConfigFn);
  const plan = usePlan("status desk", desk && planOf(desk), FIRST);
  const page = desk && { ...desk.page, ...mine, components: (mine ?? desk.page).components ?? [] };
  const save = (next: StatusConfig) => {
    setMine(next);
    keep.mutate(next, { onError: refused, onSettled: () => setTimeout(() => setMine((last) => (last === next ? null : last)), 1500) });
  };
  return (
    <div className={css.desk}>
      {desk && page && <BarTools><PageButtons desk={desk} page={page} save={save} /></BarTools>}
      <Split
        label="What customers see"
        rail={
          <Block kind="person" title="What customers see" meta={!desk ? <Hole w={132} /> : desk.isPublic ? new URL(desk.path, location.origin).host + desk.path : "private"}>
            <div className={css.beside}><StatusPage model={desk?.model} now={desk?.now} name="p" /></div>
          </Block>
        }
      >
        {desk ? desk.untold.map((one, i) => <NotTold key={one.key} one={one} now={desk.now} first={i === 0} may={desk.may.write} />) : Array.from({ length: plan.untold }, (_, i) => <NotToldWaits key={i} />)}
        {desk ? desk.told.map((one) => <ToldAlready key={one.id} one={one} now={desk.now} may={desk.may.write} />) : plan.told.map((messages, i) => <ToldWaits key={i} messages={messages} />)}
        {desk && page ? <Parts desk={desk} parts={page.components} save={(components) => save({ ...page, components })} /> : <Parts waiting={plan.parts} />}
      </Split>
    </div>
  );
}
