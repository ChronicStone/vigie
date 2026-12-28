import { useMemo, type ReactNode } from "react";
import type { EventStory, EventTable, Related } from "@server/api/events.ts";
import { eventStoryFn } from "@web/fns/events.ts";
import { useFn } from "@web/lib/api.ts";
import * as say from "@web/lib/say.ts";
import { filterOf, toOf, type Address } from "@web/lib/subject.ts";
import { Answer, Block, Button, CopyButton, type Figure, Figures, type FigureToCome, Hole, IconButton, type Kind, Line, Lines, Name, ObjectHeader, Pairs, Recorded, Sheet, Tag, usePlan } from "../kit/index.ts";
import { Value } from "../shell/recorded-fields.tsx";
import { Fields, groupsOf, groupsPlan, type GroupsPlan } from "./fields.tsx";
import { Stages } from "./stages.tsx";
import css from "./story.module.css";
import { amount, kindName, labelOf, saysOf, shadeAt, valueSaid } from "./words.ts";

type Limit = EventTable["limit"];
type Deeds = { limit: Limit; /** The fields that split its kind best, the first ones first. */ rail: readonly string[]; onOnly: (field: string, value: string) => void; onNext?: () => void; /** Only where the event has the whole page. */ onClose?: () => void };

/** What the next wait must know of an event to stand where it will. */
type Plan = { kind: Kind; tag: boolean; facts: number; figures: FigureToCome[]; cause: string[]; stages: boolean; odd: string[]; related: number; fields: GroupsPlan };
const FIRST: Plan = { kind: "steps", tag: false, facts: 180, figures: [{ id: "main", label: "Took", note: true }], cause: [], stages: false, odd: ["durationMs", "route"], related: 2, fields: { groups: 4, names: ["method", "status", "path", "id"] } };
const planOf = (of: EventStory, rail: readonly string[]): Plan => ({
  kind: kindOf(of), tag: of.error !== null, facts: Math.min(360, factsOf(of, rail).join("  ").length * 7), figures: figuresOf(of).map(({ id, label, mark, note }) => ({ id, label, mark, ...(note !== undefined && { note: true as const }) })),
  cause: causeOf(of).map(([name]) => name), stages: of.spent !== null, odd: oddOf(of).map(({ field }) => field), related: of.related.length, fields: groupsPlan(groupsOf(of)),
});

/** One event: what it is about, where its time went, what is not as usual in it, what is around it, then all it holds. */
export function Story({ id, ...deeds }: { id: string } & Deeds) {
  const asked = useFn(eventStoryFn, { id }, { staleTime: Infinity, refetchInterval: false });
  const plan = usePlan("event", asked.data && planOf(asked.data, deeds.rail), FIRST);
  return <article className={css.story}><Answer of={asked} waiting={<Whole plan={plan} {...deeds} />}>{(event) => <Whole key={event.id} of={event} plan={plan} {...deeds} />}</Answer></article>;
}

function Whole({ of, plan, limit, rail, onOnly, onNext, onClose }: { of?: EventStory; plan: Plan } & Deeds) {
  const over = limit && of?.main && limit.field === of.main.field && of.main.value > limit.over ? limit.over : null;
  const groups = useMemo(() => of && groupsOf(of), [of]);
  const cause = of && causeOf(of);
  const [odd, related] = [of ? oddOf(of).length > 0 : plan.odd.length > 0, of ? of.related.length > 0 : plan.related > 0];
  const link = of?.error?.link;
  return (
    <>
      <ObjectHeader kind={of ? kindOf(of) : plan.kind} mono={(of ? kindOf(of) : plan.kind) !== "steps"} tone={of?.error ? "bad" : undefined} name={of?.title}
        tag={of ? <>{of.error ? <Tag>Failed</Tag> : over !== null && <Tag>Slow</Tag>}{of.browser && <Tag tone="quiet">From a browser</Tag>}</> : plan.tag && <Hole w={52} as="tag" />}
        actions={<>
          {of ? <CopyButton text={of.json}>Copy JSON</CopyButton> : <Hole w={96} as="control" />}
          <Button disabled={!onNext} onClick={onNext}>Next</Button>
          {onClose && <IconButton icon="close" label="Close" onClick={onClose} />}
        </>}
        facts={of ? of.main && <Figures label="Where its time went" figures={figuresOf(of)} /> : plan.figures.length > 0 && <Figures label="Where its time went" waiting figures={plan.figures} />}>
        {of ? <span className={css.facts}>{factsOf(of, rail).map((fact) => <span key={fact}>{fact}</span>)}</span> : <Hole w={plan.facts} />}
      </ObjectHeader>
      <Sheet>
        {(cause ?? plan.cause).length > 0 && <Block kind="issue" title="Cause" actions={link && <a href={/^https?:\/\//i.test(link) ? link : `https://${link}`} target="_blank" rel="noreferrer"><Recorded name="url">{link}</Recorded></a>}>{cause ? <Pairs rows={cause} /> : <Pairs waiting={plan.cause} />}</Block>}
        {(of ? of.spent !== null : plan.stages) && <Block kind="traces" title="Steps"><Stages of={of?.spent ?? undefined} over={over} /></Block>}
        {odd && <Block kind="find" title="Unusual" span={related ? 7 : 12} actions={<span>Usual</span>}>{of ? <Pairs rows={oddOf(of).map(oddRow)} onPress={(field) => { const one = of.odd.find((each) => each.field === field); if (one) onOnly(field, one.value); }} /> : <Pairs waiting={plan.odd} onPress={() => {}} />}</Block>}
        {related && <Block kind="module" title="Related" span={odd ? 5 : 12}>{of ? <Lines label="Related">{of.related.map((one, nth) => <Near key={nth} nth={nth} of={one} />)}</Lines> : <Lines label="Related" waiting={plan.related} />}</Block>}
        <Fields kind={of?.kind} dropped={of?.dropped ?? 0} groups={groups} plan={plan.fields} onOnly={onOnly} />
      </Sheet>
    </>
  );
}
/** What is not as usual in it, but for what the cause already says. */
const oddOf = ({ odd, error }: EventStory) => odd.filter(({ value }) => ![error?.why, error?.fix].some((said) => said && String(value) && said.startsWith(String(value)))).slice(0, 8);

/** A route or a page is a name of the code, a sentence is not. */
const kindOf = ({ about, error }: Pick<EventStory, "about" | "error">): Kind => (about && !error ? "service" : "steps");
const causeOf = ({ error }: EventStory) => [["Why", error?.why], ["What to do", error?.fix]].filter((pair): pair is [string, string] => Boolean(pair[1]));
function factsOf({ t, beside }: EventStory, rail: readonly string[]) {
  const order = (field: string) => { const at = rail.indexOf(field); return at < 0 ? rail.length : at; };
  return [say.clock(t, "second"), ...beside.toSorted((a, b) => order(a.field) - order(b.field)).map(({ field, value }) => saysOf(field, value))];
}
const oddRow = ({ field, value, usual }: EventStory["odd"][number]): readonly [string, ReactNode] => [field, <span key={field} className={css.odd}><b><Value name={field}>{valueSaid(field, value) || "null"}</Value></b><i>{usual === null ? "none" : valueSaid(field, usual)}</i></span>];

/** The main number, then the parts that took the most of it, in their order. */
function figuresOf({ main, spent }: EventStory): Figure[] {
  if (!main) return [];
  const parts = (spent?.parts ?? []).map((part, at) => ({ ...part, at }));
  const long = new Set(parts.filter(({ took }) => took !== null && took > 0).toSorted((a, b) => b.took! - a.took!).slice(0, 3));
  let passed = 0;
  return [
    { id: "main", label: labelOf(main.field), ...say.read(amount(main.field, main.value)), note: main.usual === null ? undefined : `usually ${amount(main.field, main.usual)}` },
    ...parts.flatMap((part): Figure[] => {
      passed += part.took ?? 0;
      // What came after the first byte is no share of it.
      return long.has(part) ? [{ id: part.name, label: labelOf(part.name), mark: `var(--k-step-${shadeAt(part.at)})`, ...say.read(say.length(part.took!)), note: passed <= main.value * 1.02 ? say.share(part.took! / main.value) : undefined }] : [];
    }),
  ];
}

/** Another event, the trace, the same person, the release. */
function Near({ of, nth }: { of: Related; nth: number }) {
  const row = (name: ReactNode, figure: string, to: Address, after = "") => { const read = say.read(figure); return <Line nth={nth} name={name} figure={{ ...read, unit: [read.unit, after].filter(Boolean).join(" ") || undefined }} to={to} />; };
  // A release and what a person did are read over their own hours, not those of this list.
  const clear = { from: undefined, to: undefined };
  switch (of.is) {
    case "event": return row(of.kind === "request" ? "Request" : kindName(of.kind), of.status ? String(of.status) : of.took ? say.length(of.took) : `${of.after < 0 ? "−" : "+"}${say.length(Math.abs(of.after))}`, { to: "/logs", search: { kind: of.kind, event: of.id } });
    case "trace": return row("Trace", say.times(of.steps, "step"), toOf({ is: "trace", id: of.id }));
    case "same": return row(labelOf(of.field).replace(/ id$/i, ""), say.times(of.events, "event"), { to: "/logs", search: { q: filterOf({ is: "field", field: of.field, value: of.value }) } });
    case "release": { const { to, search } = toOf({ is: "release", name: of.version }); return row(<Name plain bare of={{ is: "release", name: of.version }} />, say.length(Math.max(60_000, Math.round(of.since / 60_000) * 60_000)), { to, search: { ...search, ...clear } }, "old"); }
  }
}
