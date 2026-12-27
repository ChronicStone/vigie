import type { homeNeedsFn } from "@web/fns/home.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { errorText, useAct } from "@web/lib/api.ts";
import { figure, length, read } from "@web/lib/say.ts";
import { Block, Button, ButtonLink, Hole, Measure, Read, StepArea, Tag, toast, type Kind } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import css from "./home.module.css";

type Need = Awaited<ReturnType<typeof homeNeedsFn>>["needs"][number];
export const ABOUT: Record<Need["about"], Kind> = { queue: "queue", channel: "message", alert: "bell", approval: "agent", issue: "issue" };
const OPEN: Record<Need["about"], string> = { queue: "Open queue", channel: "Open channels", alert: "Open alert", approval: "Open", issue: "Open issue" };

const hasCurve = ({ trend }: Need) => trend.length > 1;
/** The block of a need before it comes: its curve, and how many lines a reason takes. Never what it says. */
export type NeedPlan = { curve: boolean; lines: number };
export const planOf = (need: Need): NeedPlan => ({ curve: hasCurve(need), lines: need.reason ? Math.ceil(need.reason.length / 48) : 0 });

/** The yes or the no an agent waits for. The same one as on its issue and in Triggers. */
function Decide({ id }: { id: string }) {
  const decide = useAct(decideFn);
  const answer = (yes: boolean) => decide.mutate({ id, yes }, { onError: (error) => toast(errorText(error)) });
  const working = (yes: boolean) => decide.isPending && decide.variables?.yes === yes;
  return <><Button disabled={decide.isPending} working={working(false)} onClick={() => answer(false)}>Refuse</Button><Button kind="primary" disabled={decide.isPending} working={working(true)} onClick={() => answer(true)}>Allow</Button></>;
}

/** What waits for a person, beside the big chart: two at most, the most urgent first. */
export function Now({ needs, plan, to }: { needs: Need[] | undefined; /** Each block of the last time. */ plan: readonly NeedPlan[]; /** The end of the period. */ to: number }) {
  if (!needs) return plan.length ? plan.map(({ curve, lines }, i) => <Block key={i} title={<Hole w={140} />} footer={<Hole w={112} as="control" />}><Measure />{Array.from({ length: lines }, (_, line) => <p key={line} className={css.reason}><Hole w={line + 1 < lines ? "92%" : "56%"} /></p>)}{curve && <StepArea waiting />}</Block>) : <div className={css.calm} />;
  if (!needs.length) return <div className={css.calm}>Nothing needs you</div>;
  return needs.map((need) => (
    <Block
      key={need.id}
      kind={ABOUT[need.about]}
      asks={Boolean(need.asks)}
      tone={need.asks ? undefined : "bad"}
      title={need.title}
      link={need.asks && <Go to={need.to} />}
      tag={need.asks ? need.asks.after && <Tag tone="quiet">{`After ${need.asks.after}`}</Tag> : <Tag>{length(to - need.since)}</Tag>}
      footer={need.asks ? <Decide id={need.asks.id} /> : <ButtonLink render={<Go to={need.to} />}>{OPEN[need.about]}</ButtonLink>}
    >
      <Measure {...(need.value === null ? { value: "\u2013", unit: need.unit } : need.unit ? read(figure(need.value, need.unit, "short")) : { value: figure(need.value, "", "short") })} label={need.label} aside={need.why} />
      {need.reason && <p className={css.reason}><Read>{need.reason}</Read></p>}
      {hasCurve(need) && <StepArea values={need.trend} />}
    </Block>
  ));
}
