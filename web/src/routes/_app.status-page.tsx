import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { StatusConfig, StatusDesk } from "@server/api/status.ts";
import { saveStatusConfigFn, statusDeskFn } from "@web/fns/reliability.ts";
import { CHECKED, useAct, useFn } from "@web/lib/api.ts";
import { Answer, Block, Parts as Column, Sheet, usePlan } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { refused } from "../shell/refused.ts";
import { NotTold, NotToldWaits, PageButtons, ToldAlready, ToldWaits } from "../status/desk.tsx";
import { Brief, PastLines, pastOf } from "../status/page.tsx";
import { Parts } from "../status/parts.tsx";
import { FIRST, planOf } from "../status/plan.ts";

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
  const [untold, told] = desk ? [desk.untold, desk.told] : [[], []];
  const troubleOf = (names: readonly string[]) => desk?.model.components.find(({ name, trouble }) => trouble && names.includes(name))?.trouble ?? null;
  const telling = desk ? untold.length + told.length : plan.untold + plan.told.length;
  const isTelling = telling > 0;
  const isAlone = telling === 1;
  // As high as what stands beside it.
  const span = isAlone ? 8 : undefined;
  const messages = (
    <>
      {desk ? untold.map((one, i) => <NotTold key={one.key} span={span} one={one} now={desk.now} first={i === 0} may={desk.may.write} />) : Array.from({ length: plan.untold }, (_, i) => <NotToldWaits key={i} span={span} />)}
      {desk ? told.map((one) => <ToldAlready key={one.id} span={span} one={one} trouble={troubleOf(one.parts)} now={desk.now} may={desk.may.write} />) : plan.told.map((count, i) => <ToldWaits key={i} span={span} messages={count} />)}
    </>
  );
  const past = desk && pastOf(desk.model);
  const seen = <Block span={4} kind="browser" title="What customers see" meta={desk && !desk.isPublic ? "private" : undefined}><Brief model={desk?.model} /></Block>;
  const parts = desk && page ? <Parts desk={desk} parts={page.components} save={(components) => save({ ...page, components })} /> : <Parts waiting={plan.parts} />;
  return (
    <>
      {desk && page && <BarTools><PageButtons desk={desk} page={page} save={save} /></BarTools>}
      {/* What is wrong comes first. When nothing is, what the page is made of does. */}
      <Sheet>
        {!isTelling && parts}
        {isTelling && (isAlone ? messages : <Column span={8}>{messages}</Column>)}
        {isTelling && seen}
        {isTelling && parts}
        {plan.past > 0 && <Block span={isTelling ? 12 : 8} kind="clock" title="Before">{past ? <PastLines past={past} /> : <PastLines waiting={plan.past} />}</Block>}
        {!isTelling && seen}
      </Sheet>
    </>
  );
}
