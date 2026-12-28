import type { ReactNode } from "react";
import type { StatusModel } from "@server/api/status.ts";
import { at as when, clock, day, share as percent, times } from "@web/lib/say.ts";
import { Hole, PixelIcon, State, usePlan } from "../kit/index.ts";
import css from "./status.module.css";
import { headline, lasted, SAID } from "./words.ts";

type Part = StatusModel["components"][number];
type Told = StatusModel["active"][number];
/** What the page had the last time: for each thing that was told how long each message was, for each group how many parts. */
type Plan = { about: boolean; told: number[][]; groups: { isNamed: boolean; parts: number }[]; hasUptime: boolean; before: number };
const FIRST: Plan = { about: false, told: [], groups: [{ isNamed: false, parts: 4 }], hasUptime: false, before: 0 };
const groupsOf = (model: StatusModel) => [...new Set(model.components.map(({ group }) => group))].map((group) => ({ group, parts: model.components.filter((one) => one.group === group) }));
export const pastOf = (model: StatusModel) => (model.show.past ? model.past.filter(({ updates }) => updates.length > 0) : []);
const planOf = (model: StatusModel): Plan => ({ about: Boolean(model.description), told: model.active.flatMap(({ updates }) => (updates.length ? [updates.map(({ message }) => message.length)] : [])), groups: groupsOf(model).map(({ group, parts }) => ({ isNamed: Boolean(group), parts: parts.length })), hasUptime: model.show.uptime, before: pastOf(model).length });

/** What customers read: what is so now and what was said of it, then each part with its days. Without a model it waits, with what it had the last time. */
export function StatusPage({ model, now = 0 }: { model?: StatusModel; now?: number }) {
  const plan = usePlan("status page", model && planOf(model), FIRST);
  if (!model) return (
    <div className={css.page} aria-busy="true">
      <header className={css.head}><Hole w={120} /></header>
      <section className={css.sheet}>
        <div className={css.now}><Hole w={18} as="figure" /><Hole w="46%" as="figure" /><time><Hole w={32} /></time></div>
        {plan.about && <p className={css.about}><Hole w="70%" /></p>}
        {plan.told.map((messages, i) => <ol key={i} className={css.posts}>{messages.map((long, at) => <li key={at}><time><Hole w={32} /></time><p>{Array.from({ length: Math.ceil(long / ON_A_LINE) }, (_, line) => <span key={line} className={css.line}><Hole w={`${92 - ((line * 31) % 50)}%`} /></span>)}</p></li>)}</ol>)}
      </section>
      <div className={css.sheet}>{plan.groups.map(({ isNamed, parts }, i) => <section key={i} className={css.parts}>{isNamed && <h2><Hole w={64} /></h2>}{Array.from({ length: parts }, (_, at) => <div key={at} className={css.part} data-uptime={plan.hasUptime || undefined}><b><Hole w={`${88 - ((at * 23) % 40)}%`} /></b><span className={css.days}><Hole w="100%" as="bar" /></span>{plan.hasUptime && <span className={css.uptime}><Hole w={40} /></span>}<Hole w={56} /></div>)}</section>)}</div>
      {plan.before > 0 && <section className={css.sheet}><h2 className={css.of}>Before</h2><PastLines waiting={plan.before} /></section>}
    </div>
  );
  const told = model.active.filter(({ updates }) => updates.length > 0);
  // The headline names the only one there is.
  const isNamed = told.length > 1 || model.components.filter(({ trouble }) => trouble).length > 1;
  const from = model.show.history && model.components.some(({ checked }) => checked) ? model.components[0]?.days[0]?.at : undefined;
  return (
    <div className={css.page}>
      <header className={css.head}><h1>{model.title}</h1>{!/status/i.test(model.title) && <span>Status page</span>}</header>
      <section className={css.sheet} aria-label="Now">
        <Now model={model}><time>{clock(now)}</time></Now>
        {model.description && <p className={css.about}>{model.description}</p>}
        {told.map((one) => <Posts key={one.id} told={one} now={now} named={isNamed} />)}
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
/** Letters of a message on one line, on a phone. */
const ON_A_LINE = 42;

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
/** The same beside its settings, without what stands next to it there: its headline, the last words, and how each part is. */
export function Brief({ model }: { model?: StatusModel }) {
  const parts = usePlan("status page in brief", model && Math.min(FEW, model.components.length), 4);
  if (!model) return <div className={css.brief}><div className={css.now}><Hole w={18} as="figure" /><Hole w="60%" as="figure" /></div><ul>{Array.from({ length: parts }, (_, i) => <li key={i}><Hole w={96 - ((i * 29) % 40)} /><Hole w={56} /></li>)}</ul></div>;
  const last = model.active.flatMap(({ updates }) => updates).toSorted((a, b) => b.at - a.at)[0];
  const more = model.components.length - FEW;
  return (
    <div className={css.brief}>
      <Now model={model} />
      {last && <p className={css.about}>{last.message}</p>}
      <ul>{model.components.slice(0, FEW).map((one) => <li key={one.key}><span>{one.name}</span><How part={one} /></li>)}{more > 0 && <li><span>{more} more</span></li>}</ul>
    </div>
  );
}

/** What was said about one thing, the last words first. */
function Posts({ told: { title, components, updates }, now, named = false }: { told: Told; now: number; named?: boolean }) {
  if (!updates.length) return null;
  const about = components.join(", ") || title;
  return (
    <section aria-label={about}>
      {named && <h2 className={css.of}>{about}</h2>}
      <ol className={css.posts}>
        {updates.map(({ at, message }) => <li key={at}><time dateTime={new Date(at).toISOString()}>{when(at, "short", now)}</time><p>{message}</p></li>)}
      </ol>
    </section>
  );
}

export const How = ({ part: { trouble, checked } }: { part: Pick<Part, "trouble" | "checked"> }) => <State tone={trouble && trouble !== "maintenance" ? "bad" : trouble || !checked ? "quiet" : "good"}>{trouble ? SAID[trouble] : checked ? "Works" : "Not checked"}</State>;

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
const [WIDE, TALL, ROW] = [3, 27, 4];
/** Under ten minutes in a day is not a bad day. */
const isBad = (share: number | null) => share !== null && share < 99.3;
/** A day is one block wide when there are ninety of them, four when there are thirty. */
const across = (count: number) => (count > 60 ? 1 : count > 31 ? 2 : 4);

/** The days of one part, each a stack of blocks: the lines between its rows are drawn once, over all of them. A day that nothing checked keeps its foot. */
export function Days({ part: { name, days, checked, trouble }, now }: { part: Part; now: number }) {
  const blocks = across(days.length);
  const step = blocks * ROW + (blocks > 1 ? 2 : 0);
  const lost = days.filter(({ share }) => isBad(share)).length;
  const isWrong = trouble !== null && trouble !== "maintenance";
  return (
    <svg className={css.days} viewBox={`0 0 ${days.length * step} ${TALL}`} preserveAspectRatio="none" role="img" aria-label={`${name}, ${times(days.length, "day")}: ${!checked ? "not checked" : lost ? `${lost} with a failure` : "none with a failure"}`}>
      {days.map(({ at, share, incidents }, i) => {
        const minutes = share === null ? 0 : Math.round(((100 - share) / 100) * (Math.min(DAY, now - at) / 60_000));
        const isToday = at + DAY > now;
        const top = share === null ? TALL - WIDE : 0;
        return (
          <path key={at} data-day={isToday && isWrong ? "now" : isBad(share) ? "bad" : share === null ? "unknown" : undefined} d={Array.from({ length: blocks }, (_, block) => `M${i * step + block * ROW} ${top}h${WIDE}V${TALL}h-${WIDE}z`).join("")}>
            <title>{[day(at), share === null ? "not checked" : minutes ? `${lasted(minutes * 60_000)} of failure` : "worked all day", ...incidents].join("\n")}</title>
          </path>
        );
      })}
      <path data-between="" d={Array.from({ length: Math.floor(TALL / ROW) }, (_, row) => `M0 ${row * ROW + WIDE}h${days.length * step}v1H0z`).join("")} />
    </svg>
  );
}

/** Under a column of <Days />. */
export const DaysScale = ({ from }: { from: number }) => <span className={css.scale}><span>{day(from)}</span><b>Today</b></span>;
