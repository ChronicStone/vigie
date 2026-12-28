import type { ReactNode } from "react";
import type { StatusModel } from "@server/api/status.ts";
import { at as when, clock, day, share as percent, times } from "@web/lib/say.ts";
import { Hole, lettersOf, PixelIcon, State, usePlan, Words } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./status.module.css";
import { headline, lasted, SAID } from "./words.ts";

type Part = StatusModel["components"][number];
type Told = StatusModel["active"][number];
/** What the page had the last time: for each thing that was told how long each message was, for each group how many parts. */
type Plan = { about: boolean; told: number[][]; isNamed: boolean; days: number; groups: { isNamed: boolean; parts: number }[]; hasUptime: boolean; before: number };
const FIRST: Plan = { about: false, told: [], isNamed: false, days: 90, groups: [{ isNamed: false, parts: 4 }], hasUptime: false, before: 0 };
const groupsOf = (model: StatusModel) => [...new Set(model.components.map(({ group }) => group))].map((group) => ({ group, parts: model.components.filter((one) => one.group === group) }));
export const pastOf = (model: StatusModel) => (model.show.past ? model.past.filter(({ updates }) => updates.length > 0) : []);
/** The headline names the only one there is. */
const areNamed = ({ active, components }: StatusModel) => active.filter(({ updates }) => updates.length > 0).length > 1 || components.filter(({ trouble }) => trouble).length > 1;
/** From when the days go, when there are any to read. */
const daysFrom = ({ show, components }: StatusModel) => (show.history && components.some(({ checked }) => checked) ? components[0]?.days[0]?.at : undefined);
const planOf = (model: StatusModel): Plan => ({ isNamed: areNamed(model), days: daysFrom(model) === undefined ? 0 : model.daysShown, about: Boolean(model.description), told: model.active.flatMap(({ updates }) => (updates.length ? [updates.map(({ message }) => message.length)] : [])), groups: groupsOf(model).map(({ group, parts }) => ({ isNamed: Boolean(group), parts: parts.length })), hasUptime: model.show.uptime, before: pastOf(model).length });

/** What customers read: what is so now and what was said of it, then each part with its days. Without a model it waits, with what it had the last time. */
export function StatusPage({ model, now = 0 }: { model?: StatusModel; now?: number }) {
  const plan = usePlan("status page", model && planOf(model), FIRST);
  const onALine = useNarrow() ? 42 : 110;
  if (!model) return (
    <div className={css.page} aria-busy="true">
      <header className={css.head}><Hole w={120} /></header>
      <section className={css.sheet}>
        <div className={css.now}><Hole w={18} as="figure" /><Hole w="46%" as="figure" /><time><Hole w={32} /></time></div>
        {plan.about && <p className={css.about}><Hole w="70%" /></p>}
        {plan.told.map((messages, i) => <section key={i}>{plan.isNamed && <h2 className={css.of}><Hole w={56} /></h2>}<ol className={css.posts}>{messages.map((long, at) => <li key={at}><time><Hole w={32} /></time><p>{Array.from({ length: Math.ceil(long / onALine) }, (_, line) => <span key={line} className={css.line}><Hole w={`${92 - ((line * 31) % 50)}%`} /></span>)}</p></li>)}</ol></section>)}
      </section>
      <div className={css.sheet}>{plan.groups.map(({ isNamed, parts }, i) => <section key={i} className={css.parts}>{isNamed && <h2><Hole w={64} /></h2>}{Array.from({ length: parts }, (_, at) => <div key={at} className={css.part} data-uptime={plan.hasUptime || undefined}><b><Hole w={`${88 - ((at * 23) % 40)}%`} /></b>{plan.days ? <Days waiting={plan.days} /> : <span />}{plan.hasUptime && <span className={css.uptime}><Hole w={40} /></span>}<Hole w={56} /></div>)}</section>)}{plan.days > 0 && <div className={css.part} data-scale="" data-uptime={plan.hasUptime || undefined}><DaysScale /></div>}</div>
      {plan.before > 0 && <section className={css.sheet}><h2 className={css.of}>Before</h2><PastLines waiting={plan.before} /></section>}
    </div>
  );
  const told = model.active.filter(({ updates }) => updates.length > 0);
  const from = daysFrom(model);
  return (
    <div className={css.page}>
      <header className={css.head}><h1>{model.title}</h1>{!/status/i.test(model.title) && <span>Status page</span>}</header>
      <section className={css.sheet} aria-label="Now">
        <Now model={model}><time>{clock(now)}</time></Now>
        {model.description && <p className={css.about}>{model.description}</p>}
        {told.map((one) => <Posts key={one.id} told={one} now={now} named={areNamed(model)} />)}
      </section>
      <div className={css.sheet}>
        {groupsOf(model).map(({ group, parts }) => (
          <section key={group} className={css.parts} aria-label={group || "Parts"}>
            {group && <h2>{group}</h2>}
            {parts.map((one) => <Line key={one.key} part={one} model={model} now={now} />)}
          </section>
        ))}
        {from !== undefined && <div className={css.part} data-scale="" data-uptime={model.show.uptime || undefined}><DaysScale from={from} /></div>}
      </div>
      <Before past={pastOf(model)} />
    </div>
  );
}
/** What a visitor came for, in one line. */
function Now({ model, children }: { model: StatusModel; children?: ReactNode }) {
  const wrong = model.components.some(({ trouble }) => trouble !== null) || model.active.length > 0;
  const planned = wrong && model.overall === "maintenance";
  return (
    <div className={css.now} data-bad={(wrong && !planned) || undefined} role="status">
      <PixelIcon kind={wrong ? (planned ? "clock" : "alert") : "service"} size={18} bad={wrong && !planned} />
      <strong>{headline(model)}</strong>
      {children}
    </div>
  );
}

const FEW = 8;
/** The same beside its settings, without what stands next to it there: its name, its headline, the last words, and how each part is. */
export function Brief({ model }: { model?: StatusModel }) {
  const last = model?.active.flatMap(({ updates }) => updates).toSorted((a, b) => b.at - a.at)[0];
  const plan = usePlan("status page brief", model && { parts: Math.min(FEW, model.components.length), says: lettersOf(headline(model)), last: lettersOf(last?.message ?? "") }, { parts: 4, says: [16], last: [] });
  if (!model) return <div className={css.brief}><div className={css.said}><small><Hole w={56} /></small><strong><State><Words of={plan.says} wide={10.5} as="figure" /></State></strong>{plan.last.length > 0 && <p><Words of={plan.last} wide={6.9} /></p>}</div><ul>{Array.from({ length: plan.parts }, (_, i) => <li key={i}><Hole w={96 - ((i * 29) % 40)} /><Hole w={56} /></li>)}</ul></div>;
  const more = model.components.length - FEW;
  const isBad = model.components.some(({ trouble }) => trouble !== null && trouble !== "maintenance") || (model.active.length > 0 && model.overall !== "maintenance");
  const isKnown = model.components.some(({ checked }) => checked);
  return (
    <div className={css.brief}>
      <div className={css.said}>
        <small>{model.title}</small>
        <strong><State tone={isBad ? "bad" : isKnown ? "new" : "quiet"}>{headline(model)}</State></strong>
        {last && <p>{last.message}</p>}
      </div>
      {model.components.length > 0 && <ul>{model.components.slice(0, FEW).map((one) => <li key={one.key}><span>{one.name}</span><How part={one} /></li>)}{more > 0 && <li><span>{more} more</span></li>}</ul>}
    </div>
  );
}

/** "23 Dec 10:20": the hour is what is read. */
function Moment({ at, now }: { at: number; now: number }) {
  const [, before, hour] = /^(.*?) ?(\d\d:\d\d)?$/.exec(when(at, "short", now))!;
  return <time dateTime={new Date(at).toISOString()}>{before}{before && hour && " "}{hour && <b>{hour}</b>}</time>;
}

/** What was said about one thing, the last words first. */
function Posts({ told: { title, components, updates }, now, named = false }: { told: Told; now: number; named?: boolean }) {
  if (!updates.length) return null;
  const about = components.join(", ") || title;
  return (
    <section aria-label={about}>
      {named && <h2 className={css.of}>{about}</h2>}
      <ol className={css.posts}>
        {updates.map(({ at, message }) => <li key={at}><Moment at={at} now={now} /><p>{message}</p></li>)}
      </ol>
    </section>
  );
}

export const How = ({ part: { trouble, checked } }: { part: Pick<Part, "trouble" | "checked"> }) => <State tone={trouble && trouble !== "maintenance" ? "bad" : trouble || !checked ? "quiet" : "new"}>{trouble ? SAID[trouble] : checked ? "Works" : "Not checked"}</State>;

function Line({ part, model: { show }, now }: { part: Part; model: StatusModel; now: number }) {
  const { name, checked, uptime } = part;
  return (
    <div className={css.part} data-uptime={show.uptime || undefined}>
      <b>{name}</b>
      {show.history ? <Days part={part} now={now} /> : <span />}
      {show.uptime && <span className={css.uptime}>{checked && uptime !== null ? percent(uptime / 100) : ""}</span>}
      <How part={part} />
    </div>
  );
}

/** What people were told before. What went wrong and nobody wrote about is in the days. */
function Before({ past }: { past: readonly Told[] }) {
  if (!past.length) return null;
  return (
    <section className={css.sheet} aria-label="Before">
      <h2 className={css.of}>Before</h2>
      <PastLines past={past} />
    </section>
  );
}
/** One line each, unfolded for what was said. `waiting`: how many are to come. */
export function PastLines({ past, waiting }: { past: readonly Told[]; waiting?: undefined } | { past?: undefined; waiting: number }) {
  return (
    <div className={css.before}>
      {past ? past.map((one) => (
        <details key={one.id}>
          <summary><time>{day(one.started)}</time><span>{one.title}</span><em>{one.resolved && lasted(one.resolved - one.started)}</em></summary>
          <Posts told={one} now={one.started} />
        </details>
      )) : Array.from({ length: waiting }, (_, i) => <details key={i}><summary><time><Hole w={36} /></time><span><Hole w="52%" /></span><em><Hole w={40} /></em></summary></details>)}
    </div>
  );
}

const DAY = 86_400_000;
/** Under ten minutes in a day is not a bad day. */
const isBad = (share: number | null) => share !== null && share < 99.3;

/** The days of one part, a cell for each, in squares of one size: three across for thirty days, one for ninety. A day that nothing checked keeps its foot. `waiting`: how many are to come. */
export function Days({ part, now = 0, waiting = 0 }: { part: Part; now?: number; waiting?: undefined } | { part?: undefined; now?: undefined; waiting: number }) {
  if (!part) return <span className={css.days} aria-hidden="true">{Array.from({ length: waiting }, (_, i) => <i key={i} data-day="unknown" />)}</span>;
  const { name, days, checked, trouble } = part;
  const lost = days.filter(({ share }) => isBad(share)).length;
  const isWrong = trouble !== null && trouble !== "maintenance";
  return (
    <span className={css.days} role="img" aria-label={`${name}, ${times(days.length, "day")}: ${!checked ? "not checked" : lost ? `${lost} with a failure` : "none with a failure"}`}>
      {days.map(({ at, share, incidents }) => {
        const minutes = share === null ? 0 : Math.round(((100 - share) / 100) * (Math.min(DAY, now - at) / 60_000));
        const says = [day(at), share === null ? "not checked" : minutes ? `${lasted(minutes * 60_000)} of failure` : "worked all day", ...incidents].join("\n");
        return <i key={at} title={says} data-day={isBad(share) || (at + DAY > now && isWrong) ? "bad" : share === null ? "unknown" : undefined} />;
      })}
    </span>
  );
}

/** Under a column of <Days />. */
export const DaysScale = ({ from }: { from?: number }) => <span className={css.scale}><span>{from === undefined ? <Hole w={40} /> : day(from)}</span><b>Today</b></span>;
