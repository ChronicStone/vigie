import { type ReactNode, useState } from "react";
import type { homeNeedsFn } from "@web/fns/home.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { useAct } from "@web/lib/api.ts";
import { cellsOf } from "@web/lib/cells.ts";
import { count, figure, length } from "@web/lib/say.ts";
import { Amount, Answer, type Asked, asOf, Block, Button, Case, Empty, Hole, Meter, PixelIcon, Read, Squares, Tag } from "../kit/index.ts";
import { filled, LIMIT_AT, limitSaid, nowSaid } from "@web/lib/limit.ts";
import { Go } from "../shell/go.tsx";
import { NEEDS } from "../shell/places.ts";
import { refused } from "../shell/refused.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./home.module.css";

type Need = Awaited<ReturnType<typeof homeNeedsFn>>["needs"][number];
/** They share the height of the big chart, which has room for five of them. One that waits for a yes or a no takes the room of two. The others come when they are asked for. */
const ROOM = 5;
/** An issue has its own list under this one, the new ones first. */
const isShown = ({ about }: Need) => about !== "issue";
/** What a row has besides its two lines, for the next time it waits. */
export type NeedPlan = "cells" | "answers" | "reasoned" | null;
const planOf = (need: Need): NeedPlan => (need.asks ? (need.reason ? "reasoned" : "answers") : hasCells(need) ? "cells" : null);
const hasCells = ({ value, against }: Need) => value !== null && (!against || against.spent !== null);
/** Those of the first visit. */
export const FIRST_ROWS: NeedPlan[] = Array(ROOM).fill("cells");
const roomOf = (plan: NeedPlan) => (plan === "answers" || plan === "reasoned" ? 2 : 1);
/** As many as there is room for. */
function firstOf(needs: readonly Need[]) {
  let room = ROOM;
  const past = needs.findIndex((need) => (room -= roomOf(planOf(need))) < 0);
  return past < 0 ? needs : needs.slice(0, past);
}
const isFull = (plan: readonly NeedPlan[]) => plan.reduce((sum, one) => sum + roomOf(one), 0) >= ROOM;
export const plansOf = (needs: readonly Need[]) => firstOf(needs.filter(isShown)).map(planOf);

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
export function Now({ of, plan, to }: { of: Asked<{ needs: Need[] }>; /** Each row of the last time. */ plan: readonly NeedPlan[]; /** The end of the period. */ to: number }) {
  const [isWhole, setWhole] = useState(false);
  const all = of.data?.needs.filter(isShown);
  const first = all && firstOf(all);
  const isMore = all !== undefined && all.length > first!.length;
  const shown = isWhole ? all : first;
  return (
    <Block kind="alert" tone={shown?.some(({ asks }) => !asks) ? "bad" : undefined} title="Needs attention" meta={!all ? <Hole w={12} /> : isMore || !all.length ? undefined : count(all.length)} actions={isMore && <Button onClick={() => setWhole(!isWhole)}>{isWhole ? "Fewer" : `All ${count(all.length)}`}</Button>} first>
      <Answer of={of} waiting={<Rows isFull={isFull(plan)}>{plan.map((has, i) => <Coming key={i} has={has} nth={i} />)}</Rows>}>
        {() => (shown?.length ? <Rows isWhole={isWhole} isFull={isFull(shown.map(planOf))}><Each needs={shown} to={to} /></Rows> : <Empty kind="bell">Nothing needs you</Empty>)}
      </Answer>
    </Block>
  );
}
const Rows = ({ isWhole = false, isFull, children }: { isWhole?: boolean; /** They fill their place. Fewer keep the height of a row. */ isFull: boolean; children: ReactNode }) => <ul className={css.needs} data-scrolls="" data-whole={isWhole || undefined} data-full={isFull || undefined}>{children}</ul>;

const Coming = ({ has, nth }: { has: NeedPlan; nth: number }) => (
  <Case waiting>
    <i /><span className={css.called}><Hole w={128 + ((nth * 37) % 60)} /></span><time><Hole w={40} /></time>
    <div className={css.said}><p><Hole w={132 - ((nth * 13) % 27)} /></p>{has === "reasoned" && <p className={css.reason}><Hole w={196} /></p>}{has === "cells" && <span className={css.drawn}><Hole w={96} as="bar" /></span>}</div>
    {(has === "answers" || has === "reasoned") && <span className={css.answers}><Hole w={74} as="control" /><Hole w={62} as="control" /></span>}
  </Case>
);

function Each({ needs, to }: { needs: readonly Need[]; to: number }) {
  // On a phone they end the line of the words.
  const cells = cellsOf(needs.flatMap(({ against, value }) => (against ? [] : (value ?? 0))), useNarrow() ? 6 : undefined);
  const asked = needs.find(({ asks }) => asks);
  return needs.map((need) => {
    const { against, value, label, asks } = need;
    return (
      <Case key={need.id}>
        <PixelIcon kind={NEEDS[need.about]} bad={!asks} />
        <Go to={need.to} className={css.called} data-press=""><Read as={asks ? undefined : asOf(NEEDS[need.about])}>{need.title}</Read></Go>
        <time>{to - need.since < 1000 ? "Now" : length(to - need.since)}</time>
        <div className={css.said}>
          <p><b>{against ? <Amount>{nowSaid(against)}</Amount> : value === null ? "\u2013" : figure(value, need.unit ?? "", "short")}{!against && label && ` ${label}`}</b>{whyOf(need) && <span>{` \u00b7 ${whyOf(need)}`}</span>}</p>
          {need.reason && <p className={css.reason}><Read wraps>{need.reason}</Read></p>}
          {hasCells(need) && !asks && <span className={css.drawn}>{against ? <Meter value={filled(against.spent)} of={1} limit={LIMIT_AT} bad label={`${need.title}: ${nowSaid(against)}`} /> : <Squares of={Array<"bad">(cells(value!)).fill("bad")} says={`${value} ${label}`} />}</span>}
        </div>
        {asks && <span className={css.answers}>{asks.after && <Tag tone="quiet">{`After ${asks.after}`}</Tag>}<Decide id={asks.id} first={need === asked} /></span>}
      </Case>
    );
  });
}
