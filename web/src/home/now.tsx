import { useState } from "react";
import type { homeNeedsFn } from "@web/fns/home.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { useAct } from "@web/lib/api.ts";
import { cellsOf } from "@web/lib/cells.ts";
import { count, figure, length } from "@web/lib/say.ts";
import { asOf, Block, Button, Empty, Hole, type Kind, Meter, PixelIcon, Read, Squares, Tag } from "../kit/index.ts";
import { filled, LIMIT_AT, limitSaid, nowSaid } from "@web/lib/limit.ts";
import { Go } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";
import css from "./home.module.css";

type Need = Awaited<ReturnType<typeof homeNeedsFn>>["needs"][number];
export const ABOUT: Record<Need["about"], Kind> = { queue: "queue", channel: "message", alert: "bell", approval: "agent", issue: "issue" };
/** They share the height of the big chart. The others come when they are asked for. */
const MOST = 5;
/** An issue has its own list under this one, the new ones first. */
const isShown = ({ about }: Need) => about !== "issue";
/** What a row has besides its two lines, for the next time it waits. */
export type NeedPlan = "cells" | "answers" | null;
const planOf = (need: Need): NeedPlan => (need.asks ? "answers" : hasCells(need) ? "cells" : null);
const hasCells = ({ value, against }: Need) => value !== null && (!against || against.spent !== null);
/** Those of the first visit. */
export const FIRST_ROWS: NeedPlan[] = Array(MOST).fill("cells");
export const plansOf = (needs: readonly Need[]) => needs.filter(isShown).slice(0, MOST).map(planOf);

/** Who is in the way, or what the figure of an alert is and where it should have stayed. */
const whyOf = ({ against, label, why }: Need) => (against ? [label, against.goal !== null && `limit ${limitSaid(against)}`].filter(Boolean).join(", ") : why);

/** The yes or the no an agent waits for. The same one as on its issue and in Triggers. */
function Decide({ id, first }: { id: string; /** The one white button of the page. */ first: boolean }) {
  const decide = useAct(decideFn);
  const answer = (yes: boolean) => decide.mutate({ id, yes }, { onError: refused });
  const working = (yes: boolean) => decide.isPending && decide.variables?.yes === yes;
  return <><Button disabled={decide.isPending} working={working(false)} onClick={() => answer(false)}>Refuse</Button><Button kind={first ? "primary" : "secondary"} disabled={decide.isPending} working={working(true)} onClick={() => answer(true)}>Allow</Button></>;
}

/** What waits for a person, beside the big chart, the most urgent first. */
export function Now({ needs, plan, to }: { needs: Need[] | undefined; /** Each row of the last time. */ plan: readonly NeedPlan[]; /** The end of the period. */ to: number }) {
  const [isWhole, setWhole] = useState(false);
  const all = needs?.filter(isShown);
  const shown = isWhole ? all : all?.slice(0, MOST);
  const cells = cellsOf(shown?.flatMap((need) => (need.against ? [] : (need.value ?? 0))) ?? []);
  const bad = shown?.some(({ asks }) => !asks);
  if (shown && !shown.length) return <Block kind="alert" title="Needs attention"><Empty kind="bell">Nothing needs you</Empty></Block>;
  return (
    <Block kind="alert" tone={bad ? "bad" : undefined} title="Needs attention" meta={!all ? <Hole w={12} /> : all.length > MOST ? undefined : count(all.length)} actions={all && all.length > MOST && <Button onClick={() => setWhole(!isWhole)}>{isWhole ? "Fewer" : `All ${count(all.length)}`}</Button>} first>
      <ul className={css.needs} data-scrolls="" data-full={(shown ?? plan).length >= MOST || undefined}>
        {!shown ? plan.map((has, i) => (
          <li key={i} data-wait="" aria-hidden="true"><i /><span className={css.called}><Hole w={128 + ((i * 37) % 60)} /></span><time><Hole w={40} /></time><p><Hole w={`${72 - ((i * 13) % 27)}%`} /></p>{has === "cells" && <span className={css.drawn}><Hole w="60%" as="bar" /></span>}{has === "answers" && <span className={css.answers}><Hole w={74} as="control" /><Hole w={62} as="control" /></span>}</li>
        )) : shown.map((need) => (
          <li key={need.id}>
            <PixelIcon kind={ABOUT[need.about]} bad={!need.asks} />
            <Go to={need.to} className={css.called}><Read as={asOf(ABOUT[need.about])}>{need.title}</Read></Go>
            <time>{length(to - need.since)}</time>
            <p><b>{need.against ? nowSaid(need.against) : need.value === null ? "\u2013" : figure(need.value, need.unit ?? "", "short")}{!need.against && need.label && ` ${need.label}`}</b>{whyOf(need) && <span>{whyOf(need)}</span>}</p>
            {need.reason && <p className={css.reason}><Read wraps>{need.reason}</Read></p>}
            {hasCells(need) && !need.asks && <span className={css.drawn}>{need.against ? <Meter value={filled(need.against.spent)} of={1} limit={LIMIT_AT} bad label={`${need.title}: ${nowSaid(need.against)}`} /> : <Squares of={Array<"bad">(cells(need.value!)).fill("bad")} says={`${need.value} ${need.label}`} />}</span>}
            {need.asks && <span className={css.answers}>{need.asks.after && <Tag tone="quiet">{`After ${need.asks.after}`}</Tag>}<Decide id={need.asks.id} first={need === shown.find(({ asks }) => asks)} /></span>}
          </li>
        ))}
      </ul>
    </Block>
  );
}
