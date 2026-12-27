import { useState, type ReactNode } from "react";
import type { VisitFact, VisitOnly, WebFigure, WebFigureName, WebOverview, WebRow, WebRows } from "@server/api/web-types.ts";
import { change, count, read as apart, share, times } from "@web/lib/say.ts";
import { Block, ButtonLink, Button, Chart, type ChartProps, Figures, Ident, Legend, Menu, MenuItem, Ranks, type Ranked, type RankHead, Reached, Read, Select, Segmented, type Figure, type Kind, Tabs, Tag, ThingMenu, type Reading } from "../kit/index.ts";
import { toOf } from "@web/lib/subject.ts";
import { useNarrow } from "../kit/media.ts";
import { Go } from "../shell/go.tsx";
import { type Fact, factRead, stay } from "./words.tsx";

type Say = (value: number) => string;
const many: Say = (value) => count(value);
const part: Say = (value) => share(value, "short");
/** Its name, and how its figure is said. The order is the one of the page. */
const FIGURES: Record<WebFigureName, { label: string; say: Say; counts?: true }> = {
  visits: { label: "Visits", say: many, counts: true },
  views: { label: "Views", say: many, counts: true },
  signedIn: { label: "Signed in", say: part },
  onePage: { label: "One page only", say: part },
  time: { label: "Time there", say: stay },
  error: { label: "Met an error", say: part },
};
export const NAMES = Object.keys(FIGURES) as WebFigureName[];

export function WebFigures({ data, value, onChange }: { data: WebOverview | undefined; value: WebFigureName; onChange: (value: WebFigureName) => void }) {
  const said = { label: "Visits of this period", value, onChange: (id: string) => onChange(id as WebFigureName) };
  if (!data) return <Figures {...said} waiting figures={NAMES.map((id) => ({ id, label: FIGURES[id].label, trend: true }))} />;
  const figures = NAMES.map((id): Figure => {
    const { value: now, before, bad, line } = data.figures[id];
    const { label, say, counts } = FIGURES[id];
    const at = (time: number): Reading | null => { const one = line[Math.floor((time - data.start) / data.step)]; return one == null ? null : apart(say(one)); };
    return { id, label, ...(now === null ? { value: "\u2013" } : apart(say(now))), note: counts ? moved(now, before) : bad && before !== null ? `usually ${say(before)}` : undefined, tone: bad ? "bad" : undefined, trend: line, at };
  });
  return <Figures {...said} figures={figures} />;
}
/** Too few before say nothing of now. */
const moved = (now: number | null, before: number | null) => (now === null || before === null || before < 30 ? undefined : change(now / before - 1));

const seriesOf = (id: WebFigureName, figure?: WebFigure): Pick<ChartProps, "kind" | "series"> => ({ kind: FIGURES[id].counts ? "count" : "line", series: [{ id, label: FIGURES[id].label, tone: figure?.bad ? "bad" : 1, values: figure?.line ?? [], fill: true }] });

/** The figure that is chosen, over the same hours of the period before. */
export function WebChart({ data, shown, periods: [now, before] }: { data: WebOverview | undefined; shown: WebFigureName; periods: readonly [now: string, before: string] }) {
  const { label, say } = FIGURES[shown];
  const figure = data?.figures[shown];
  const past = figure?.beforeLine.some((value) => value !== null) ? figure.beforeLine : undefined;
  const common = { title: label, height: 220, quiet: true, names: "all" } as const;
  const tag = data && (data.isOneAddress ? <Tag>One address for all</Tag> : data.sample !== null && <Tag tone="quiet">{`${share(data.sample, "short")} of the loads`}</Tag>);
  return (
    <Block kind="chart" title={label} tag={tag} actions={<Legend of={[{ id: "now", label: now, bad: figure?.bad }, ...(past || !data ? [{ id: "before", label: before, as: "before" as const }] : [])]} />}>
      {data ? <Chart key={shown} {...common} start={data.start} step={data.step} format={say} before={past && { name: before, values: past }} {...seriesOf(shown, figure)} /> : <Chart waiting {...common} {...seriesOf(shown)} />}
    </Block>
  );
}

type PageList = "seen" | "arrived" | "left";
const LISTS: readonly { value: PageList; label: string }[] = [{ value: "seen", label: "Seen" }, { value: "arrived", label: "Arrived on" }, { value: "left", label: "Left from" }];
const PAGE_HEADS: readonly RankHead[] = [{ label: "Visits", width: 84 }, { label: "One page only", width: 112, roomy: true }, { label: "Time", width: 92, roomy: true }, { label: "Met an error", width: 100 }];
const PAGES = 7;

export function WebPages({ data, on, onOnly }: { data: WebOverview | undefined; on?: string; onOnly: (page: string) => void }) {
  const [list, setList] = useState<PageList>("seen");
  const [isWhole, setWhole] = useState(false);
  const narrow = useNarrow();
  const all = data?.pages[list];
  const several = (data?.sites.length ?? 0) > 1;
  const visits = data?.figures.visits.value || 1;
  const shown = all && (isWhole || all.rows.length + all.more <= PAGES + 1 ? all.rows : all.rows.slice(0, PAGES));
  const rest = all ? all.rows.length - shown!.length + all.more : 0;
  const idOf = ({ service, page }: { service: string; page: string }) => `${service} ${page}`;
  const rows = shown?.map((one): Ranked => ({
    id: idOf(one),
    name: several ? <><Ident>{one.page}</Ident><small><Read as="text">{one.service}</Read></small></> : <Ident>{one.page}</Ident>,
    share: one.visits / visits,
    figures: [count(one.visits), one.onePage === null ? "\u2013" : share(one.onePage, "short"), one.time === null ? "\u2013" : stay(one.time), one.error ? share(one.error, "short") : "0"],
    bad: one.bad ? 3 : undefined,
  }));
  if (rest) rows!.push({ id: "rest", name: times(rest, isWhole ? "other page" : "more page"), share: 0, figures: [], isRest: true });
  const choice = { label: "Which pages", value: list, onChange: setList };
  return (
    <Block kind="browser" title="Pages" actions={narrow ? <Select {...choice} hideLabel options={LISTS} /> : <Segmented {...choice} options={LISTS} />}>
      <Ranks label="Pages" title="Page" heads={PAGE_HEADS} rows={rows} on={shown?.filter(({ page }) => page === on).map(idOf)[0]} linkOf={(id) => { const { service, page } = shown!.find((one) => idOf(one) === id)!; return <Go {...toOf({ is: "page", service, page })} />; }} onMore={isWhole ? undefined : () => setWhole(true)} menu={(id) => { const one = shown!.find((row) => idOf(row) === id)!; return <ThingMenu of={{ is: "page", service: one.service, page: one.page }} onOnly={() => onOnly(one.page)} />; }} />
    </Block>
  );
}

/** The flow that follows a visit, small. `steps`: how many it had the last time. */
export function WebFlow({ data, steps, onFlow }: { data: WebOverview | undefined; steps: number; onFlow: (id: string) => void }) {
  const flow = data?.flow;
  if (!data || !flow) return <Block kind="steps" title="Flow"><Reached label="Flow" steps={undefined} waiting={steps} /></Block>;
  const { id, title, drop } = flow;
  const link = toOf({ is: "flow", id });
  return (
    <Block kind="steps" tone={drop ? "bad" : undefined} title={title} link={<Go {...link} />} tag={drop && <Tag>{`Drop at ${drop}`}</Tag>} actions={<>{data.flows.length > 0 && <Menu align="end" trigger={<Button kind="quiet" caret>Others</Button>}>{data.flows.map((one) => <MenuItem key={one.id} onSelect={() => onFlow(one.id)}>{one.title}</MenuItem>)}</Menu>}<ButtonLink kind="quiet" render={<Go {...link} />}>Open flow</ButtonLink></>}>
      <Reached label={title} steps={flow.steps.map(({ name, ...step }) => ({ id: name, ...step }))} />
    </Block>
  );
}

type Tab = { fact: VisitFact; label: string; rows: (data: WebOverview) => WebRows };
const none = ({ value }: WebRow) => value !== "";
/** How many of a list are shown before the rest is one line. */
const FIRST_ROWS = 6;
/** Where people came from, with what and from where: what they share, and how many of them came to the end of the flow. */
function Split({ kind, tabs: all, data, end, only, onOnly, under }: { kind: Kind; tabs: readonly [Tab, ...Tab[]]; data: WebOverview | undefined; /** "Paid": the last column. Null: there is no flow. */ end: string | null; only?: VisitOnly; onOnly: (fact: Fact, value: string | undefined) => void; under?: { name: string; figure?: string } }) {
  const [at, setAt] = useState<string>(all[0].fact);
  const [open, setOpen] = useState<string | null>(null);
  const tab = all.find(({ fact }) => fact === at) ?? all[0];
  const { fact, label } = tab;
  const its = data && tab.rows(data);
  const known = its && (fact === "campaign" ? its.rows.filter(none) : its.rows);
  const isWhole = open === fact;
  // One line for one other says less than the other itself.
  const shown = known && (isWhole || (known.length <= FIRST_ROWS + 1 && !its.others) ? known : known.slice(0, FIRST_ROWS));
  const visits = data?.figures.visits.value || 1;
  const row = ({ visits: n, done }: Pick<WebRow, "visits" | "done">) => ({ share: n / visits, figures: [count(n), ...(end === null ? [] : [done === null ? "\u2013" : share(done / (n || 1))])] });
  const rows = shown?.map((one): Ranked => ({ id: `=${one.value}`, name: factRead(fact, one.value), ...row(one) }));
  if (rows && known && shown!.length < known.length + (its.others ? 1 : 0)) {
    const hidden = known.slice(shown!.length);
    const sum = (read: (one: Pick<WebRow, "visits" | "done">) => number | null) => [...hidden, ...(its.others ? [its.others] : [])].reduce((total, one) => total + (read(one) ?? 0), 0);
    rows.push({ id: "rest", name: times(hidden.length + (its.others?.count ?? 0), "other"), ...row({ visits: sum((one) => one.visits), done: end === null ? null : sum((one) => one.done) }), isRest: true });
  }
  const heads: RankHead[] = [{ label: "Visits", width: 60 }, ...(end === null ? [] : [{ label: end, width: Math.min(120, Math.max(58, 16 + end.length * 8)) }])];
  return (
    <Block kind={kind} title={label} tabs={all.length > 1 ? <Tabs label={label} tabs={all.map((one) => ({ value: one.fact, label: one.label }))} value={fact} onChange={setAt} /> : undefined}>
      <Ranks key={fact} label={label} heads={heads} rows={rows} on={only?.[fact] === undefined ? undefined : `=${only[fact]}`} onPress={(id) => onOnly(fact, only?.[fact] === id.slice(1) ? undefined : id.slice(1))} onMore={isWhole ? undefined : () => setOpen(fact)} menu={(id) => <ThingMenu of={{ is: "visits", fact, value: id.slice(1), name: "" }} onOnly={() => onOnly(fact, id.slice(1))} />} under={under} empty={fact === "campaign" ? "No campaign in this period" : undefined} />
    </Block>
  );
}

export function WebRail({ data, end, only, onOnly }: { data: WebOverview | undefined; end: string | null; only?: VisitOnly; onOnly: (fact: Fact, value: string | undefined) => void }): ReactNode {
  const said = { data, end, only, onOnly };
  return (
    <>
      <Split {...said} kind="provider" tabs={[{ fact: "from", label: "Came from", rows: (one) => one.from }, { fact: "campaign", label: "Campaigns", rows: (one) => one.campaign }]} />
      <Split {...said} kind="country" tabs={[{ fact: "country", label: "Country", rows: (one) => one.country }]} />
      <Split {...said} kind="device" tabs={[{ fact: "device", label: "Device", rows: (one) => one.device }, { fact: "browser", label: "Browsers", rows: (one) => one.browser }]} under={data && data.bots > 0 ? { name: "Bots, not counted", figure: count(data.bots) } : undefined} />
    </>
  );
}
