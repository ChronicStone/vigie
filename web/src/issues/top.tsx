import type { ReactNode } from "react";
import type { homeNeedsFn } from "@web/fns/home.ts";
import type { issueList } from "@server/api/issues.ts";
import { cellsOf } from "@web/lib/cells.ts";
import { count, lowerFirst, noun, times } from "@web/lib/say.ts";
import { Amount, Block, Chart, ChartGroup, Hole, PixelIcon, Squares } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import css from "./top.module.css";

type Open = Awaited<ReturnType<typeof issueList>>["open"];
type Need = Awaited<ReturnType<typeof homeNeedsFn>>["needs"][number];
/** Work that stands still, and how much of it. */
const isStuck = ({ about, value }: Need) => (about === "queue" || about === "channel") && Boolean(value);
/** As many squares as the narrowest of these blocks has room for. */
const ROOM = 14;

/** What the inbox holds in four blocks: how many wait for someone, what they hold up, who is on them, and how they came. */
export function Top({ of, needs }: { of: Open | undefined; needs: readonly Need[] | undefined }) {
  return (
    <div className={css.top}>
      <Block plain kind="issue" tone={of && of.groups.active > 0 ? "bad" : undefined} title="Needs triage"><Triage of={of} /></Block>
      <Block plain kind="steps" tone={needs?.some(isStuck) ? "bad" : undefined} title="Operational impact"><Impact of={of} needs={needs} /></Block>
      <Block plain kind="branch" title="Fixes in flight"><Fixes of={of} /></Block>
      <Block plain kind="chart" title="Errors" meta="30 days"><Errors of={of} /></Block>
    </div>
  );
}

/** On a phone the list is the page: what to do first is one line over it. */
export function Strip({ of, needs }: { of: Open | undefined; needs: readonly Need[] | undefined }) {
  if (!of || !needs) return <p className={css.strip}><span><Hole w={108} /></span><span><Hole w={152} /></span></p>;
  const { active, new: fresh } = of.groups;
  const stuck = needs.filter(isStuck).slice(0, 2);
  return (
    <p className={css.strip}>
      <span>{active > 0 && <strong>{`${count(active)} active`}</strong>}<b>{`${count(fresh)} new`}</b></span>
      <span>{stuck.map(({ id, value, label = "" }) => <span key={id}><b>{count(value!, "short")}</b> {lowerFirst(label).split(" ")[0]}</span>)}{stuck.length < 2 && <span><b>{count(of.customers, "short")}</b> {noun(of.customers, "customer")}</span>}</span>
    </p>
  );
}

const One = ({ n, says, squares }: { n: number | undefined; says: ReactNode; squares?: ReactNode }) => <p className={css.one}><b>{n === undefined ? <Hole w={36} as="figure" /> : <Amount>{count(n, "short")}</Amount>}</b><span>{says}</span><i>{squares}</i></p>;

function Triage({ of }: { of: Open | undefined }) {
  if (!of) return <One n={undefined} says={<Hole w={88} />} />;
  const { active, new: fresh } = of.groups;
  const cells = cellsOf([active + fresh], ROOM);
  return <One n={active + fresh} says={<>{active > 0 && <strong>{`${count(active)} active`}</strong>}{fresh > 0 && ` ${count(fresh)} new`}</>} squares={active + fresh > 0 && <Squares of={[...Array<"bad">(active && cells(active)).fill("bad"), ...Array<"good">(cells(active + fresh) - (active && cells(active))).fill("good")]} says={`${count(active)} active, ${count(fresh)} new`} />} />;
}

/** What it hits, by its name alone: red says that it waits, and the squares say it in full to a reader. */
function Impact({ of, needs }: { of: Open | undefined; needs: readonly Need[] | undefined }) {
  if (!of || !needs) return <div className={css.three}>{[0, 1, 2].map((i) => <One key={i} n={undefined} says={<Hole w={72} />} />)}</div>;
  const all = [...needs.filter(isStuck).slice(0, 2).map(({ id, value, label = "", to }) => ({ id, n: value!, says: label, name: lowerFirst(label).replace(/ (?:put off|\S+)$/, ""), to, bad: true })), { id: "customers", n: of.customers, says: `${noun(of.customers, "customer")} hit`, name: noun(of.customers, "customer"), to: undefined, bad: false }];
  const cells = cellsOf(all.map(({ n }) => n), ROOM);
  return <div className={css.three}>{all.map(({ id, n, says, name, to, bad }) => <One key={id} n={n} says={to ? <Go to={to}>{name}</Go> : name} squares={n > 0 && <Squares of={Array<"bad" | "good">(cells(n)).fill(bad ? "bad" : "good")} says={`${count(n)} ${says}`} />} />)}</div>;
}

/** Two lines: the fixes that wait for someone, the agents at work, and then how many nobody has. */
function Fixes({ of }: { of: Open | undefined }) {
  if (!of) return <ul className={css.fixes}>{[0, 1].map((i) => <li key={i}><Hole w={96 - i * 20} /></li>)}</ul>;
  const { groups, fixes: { ready, running }, taken, waits } = of;
  const free = groups.active + groups.new + groups.quiet - taken;
  const lines = [
    ...(waits ? [{ id: "ready", kind: "branch" as const, name: ready > 1 ? times(ready, "PR", "PRs") : <a href={waits.url} target="_blank" rel="noreferrer">{`PR #${waits.pull}`}</a>, says: "Ready" }] : []),
    ...(running ? [{ id: "running", kind: "agent" as const, name: times(running, "agent"), says: "Running" }] : []),
    { id: "free", kind: "issue" as const, name: `${count(free)} open`, says: "Unassigned" },
    { id: "taken", kind: "person" as const, name: `${count(taken)} open`, says: "Assigned" },
  ];
  return <ul className={css.fixes}>{lines.slice(0, 2).map(({ id, kind, name, says }) => <li key={id}><PixelIcon kind={kind} head size={12.6} /><b>{name}</b><span>{says}</span></li>)}</ul>;
}

/** Its highest day says when and how many, over the figure of all of them. */
function Errors({ of }: { of: Open | undefined }) {
  const series = [{ id: "errors", label: "Errors", tone: 1, told: true, values: of?.errors ?? [] }] as const;
  // The figure stands where the curve is low: over its end when the highest day is one of the first.
  const early = of && of.errors.indexOf(Math.max(...of.errors)) < of.errors.length / 3;
  return (
    <div className={css.errors} data-early={early || undefined}>
      <One n={of?.errors.reduce((sum, n) => sum + n, 0)} says={null} />
      <ChartGroup period={of ? [of.start, of.start + of.errors.length * of.step] : NO_PERIOD}>{of ? <Chart title="Errors" kind="count" low axes={false} start={of.start} step={of.step} every={of.step} height={HIGH} series={series} /> : <Chart waiting title="Errors" kind="count" low axes={false} height={HIGH} series={series} />}</ChartGroup>
    </div>
  );
}
const HIGH = 64;
const NO_PERIOD: [number, number] = [0, 1];
