import { useState } from "react";
import type { Metric } from "../../../server/boards/catalog.ts";
import { Question, QuestionPart, Row, Segmented } from "../kit/index.ts";
import { calledBy, type Choice, type Other, type Two, unitOf, waysOf, withSecond } from "./ask.ts";
import { type Around, useQuestion } from "./use.ts";

const SAID: Record<Two, string> = { divide: "/", percent: "% of", minus: "−" };
const WAYS = [{ value: "none", label: "None" }, { value: "divide", label: "Ratio" }, { value: "percent", label: "Percent" }, { value: "minus", label: "Difference" }] as const;

type Asks = { choice: Choice; metrics: readonly Metric[] | undefined; more: boolean; around: Around; layout: "line" | "rows"; onChange: (next: Choice) => void; onMeet?: (metric: Metric) => void };
/** The second metric of a question: "Requests that fail / Requests". The same in Explore, in a chart and in an alert. */
export function Second({ layout, ...asks }: Asks) {
  const { metric, other } = asks.choice;
  if (metric.isTwo) return null;
  return <QuestionPart layout={layout} label="With" isQuiet={!other} value={other ? `${SAID[other.as]} ${calledBy(other)}` : "None"}><Settings {...asks} /></QuestionPart>;
}

function Settings({ choice, metrics = [], more, around, onChange, onMeet }: Omit<Asks, "layout">) {
  const { other } = choice;
  // What is made of the two comes first, and nothing is asked until there are two.
  const [as, setAs] = useState<Two | "none">(other?.as ?? "none");
  const unit = unitOf({ metric: choice.metric, how: choice.how });
  const isAlike = (metric: Metric, how: string) => unitOf({ metric, how }) === unit;
  /** One less the other says something of one unit only. */
  const kept = (next: Other): Other | undefined => {
    if (next.as !== "minus" || isAlike(next.metric, next.how)) return next;
    const way = waysOf(next.metric).find(({ value }) => isAlike(next.metric, value));
    return way && { ...next, how: way.value };
  };
  const take = (next: Two | "none") => { setAs(next); onChange(withSecond(choice, next === "none" || !other ? undefined : kept({ ...other, as: next }))); };
  const offered = metrics.filter((metric) => !metric.isTwo && (as !== "minus" || waysOf(metric).some(({ value }) => isAlike(metric, value))));
  const { show, only } = useQuestion({
    choice: other ? { metric: other.metric, how: other.how, only: other.only, by: null } : null, called: "Choose", metrics: offered, more: more && as !== "minus", around, whole: true, onMeet,
    onChange: ({ metric, how, only: narrowed }) => onChange(withSecond(choice, as === "none" ? undefined : kept({ metric, how, only: narrowed, as }))),
  });
  return (
    <>
      <Row><Segmented label="With" options={WAYS} value={as} onChange={take} /></Row>
      {as !== "none" && <Question layout="rows" show={show} only={other ? only : null} by={null} against={null} />}
    </>
  );
}
