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
const pastOf = (model: StatusModel) => (model.show.past ? model.past.filter(({ updates }) => updates.length > 0) : []);
const planOf = (model: StatusModel): Plan => ({ about: Boolean(model.description), told: model.active.flatMap(({ updates }) => (updates.length ? [updates.map(({ message }) => message.length)] : [])), groups: groupsOf(model).map(({ group, parts }) => ({ isNamed: Boolean(group), parts: parts.length })), hasUptime: model.show.uptime, before: pastOf(model).length });

/** What customers read. The page itself, and the same thing beside its settings. Without a model it waits, with what it had the last time. */
export function StatusPage({ model, now = 0, name: Name }: { model?: StatusModel; now?: number; /** The only title of the page. Beside its settings it is not one. */ name: "h1" | "p" }) {
  const plan = usePlan("status page", model && planOf(model), FIRST);
  if (!model) return (
    <div className={css.page} aria-busy="true">
      <header className={css.head}><Hole w={120} /></header>
      <div className={css.now}><Hole w={18} as="figure" /><Hole w="46%" as="figure" /><time><Hole w={32} /></time></div>
      {plan.about && <p className={css.about}><Hole w="70%" /></p>}
      {plan.told.map((messages, i) => <section key={i} className={css.told}><b><Hole w={72} /></b><ol className={css.posts}>{messages.map((long, at) => <li key={at}><time><Hole w={32} /></time><p>{Array.from({ length: Math.ceil(long / ON_A_LINE) }, (_, line) => <span key={line} className={css.line}><Hole w={`${92 - ((line * 31) % 50)}%`} /></span>)}</p></li>)}</ol></section>)}
      {plan.groups.map(({ isNamed, parts }, i) => <section key={i} className={css.parts}>{isNamed && <h2><Hole w={64} /></h2>}{Array.from({ length: parts }, (_, at) => <div key={at} className={css.part} data-uptime={plan.hasUptime || undefined}><b><Hole w={`${88 - ((at * 23) % 40)}%`} /></b><span className={css.days}><Hole w="100%" as="bar" /></span>{plan.hasUptime && <span className={css.uptime}><Hole w={40} /></span>}<Hole w={56} /></div>)}</section>)}
      {plan.before > 0 && <section className={css.before}><h2>Before</h2>{Array.from({ length: plan.before }, (_, i) => <details key={i}><summary><time><Hole w={36} /></time><span><Hole w="52%" /></span><em><Hole w={40} /></em></summary></details>)}</section>}
    </div>
  );
  const wrong = model.components.some(({ trouble }) => trouble !== null) || model.active.length > 0;
  const planned = wrong && model.overall === "maintenance";
  return (
    <div className={css.page}>
      <header className={css.head}><Name>{model.title}</Name>{!/status/i.test(model.title) && <span>Status page</span>}</header>
      <div className={css.now} data-bad={(wrong && !planned) || undefined} role="status">
        <PixelIcon kind={wrong ? (planned ? "clock" : "alert") : "service"} size={18} bad={wrong && !planned} />
        <strong>{headline(model)}</strong>
        <time>{clock(now)}</time>
      </div>
      {model.description && <p className={css.about}>{model.description}</p>}
      {model.active.map((one) => <Posts key={one.id} told={one} now={now} />)}
      {groupsOf(model).map(({ group, parts }) => (
        <section key={group} className={css.parts} aria-label={group || "Parts"}>
          {group && <h2>{group}</h2>}
          {parts.map((one) => <Line key={one.key} part={one} model={model} now={now} />)}
        </section>
      ))}
      <Before past={pastOf(model)} />
    </div>
  );
}
/** Letters of a message on one line, beside its settings or on a phone. */
const ON_A_LINE = 42;

/** What it is about on the left, what was said about it on the right. Under its own title the name is not said again. */
function Posts({ told: { title, components, updates }, now, named = true }: { told: Told; now: number; named?: boolean }) {
  if (!updates.length) return null;
  const about = components.join(", ") || title;
  return (
    <section className={css.told} aria-label={about}>
      {named && <b>{about}</b>}
      <ol className={css.posts}>
        {updates.map(({ at, message }) => <li key={at}><time dateTime={new Date(at).toISOString()}>{when(at, "short", now)}</time><p>{message}</p></li>)}
      </ol>
    </section>
  );
}

function Line({ part: { name, days, checked, trouble, uptime }, model: { show, daysShown }, now }: { part: Part; model: StatusModel; now: number }) {
  return (
    <div className={css.part} data-uptime={show.uptime || undefined}>
      <b>{name}</b>
      {checked && show.history ? <Days days={days} bad={trouble !== null && trouble !== "maintenance"} now={now} label={`${name}, ${times(daysShown, "day")}`} /> : <span />}
      {show.uptime && <span className={css.uptime}>{checked && uptime !== null ? percent(uptime / 100) : ""}</span>}
      <State tone={trouble && trouble !== "maintenance" ? "bad" : trouble || !checked ? "quiet" : "good"}>{trouble ? SAID[trouble] : checked ? "Works" : "Not checked"}</State>
    </div>
  );
}

const DAY = 86_400_000;
const STEP = 4;
/** Under ten minutes in a day is not a bad day. */
const isBad = (share: number | null) => share !== null && share < 99.3;
function Days({ days, bad, now, label }: { days: Part["days"]; bad: boolean; now: number; label: string }) {
  const lost = days.filter(({ share }) => isBad(share)).length;
  return (
    <svg className={css.days} viewBox={`0 0 ${days.length * STEP} 20`} preserveAspectRatio="none" role="img" aria-label={`${label}: ${lost ? `${lost} with a failure` : "none with a failure"}`}>
      {days.map(({ at, share, incidents }, i) => {
        const today = at + DAY > now;
        const minutes = share === null ? 0 : Math.round(((100 - share) / 100) * (Math.min(DAY, now - at) / 60_000));
        return (
          <rect key={at} x={i * STEP} width={STEP - 1} height={20} data-day={today && bad ? "now" : isBad(share) ? "bad" : share === null ? "unknown" : undefined}>
            <title>{[day(at), share === null ? "not checked" : minutes ? `${lasted(minutes * 60_000)} of failure` : "worked all day", ...incidents].join("\n")}</title>
          </rect>
        );
      })}
    </svg>
  );
}

/** What people were told before. What went wrong and nobody wrote about is in the bars. */
function Before({ past }: { past: readonly Told[] }) {
  if (!past.length) return null;
  return (
    <section className={css.before} aria-label="Before">
      <h2>Before</h2>
      {past.map((one) => (
        <details key={one.id}>
          <summary><time>{day(one.started)}</time><span>{one.title}</span><em>{one.resolved && lasted(one.resolved - one.started)}</em></summary>
          <Posts told={one} now={one.started} named={false} />
        </details>
      ))}
    </section>
  );
}
