import { useState } from "react";
import type { VisitFact, VisitOnly, WebFigure, WebFigureName, WebOverview, WebRow, WebRows } from "@server/api/web-types.ts";
import { count, lowerFirst, read as apart, share, times } from "@web/lib/say.ts";
import { Block, ButtonLink, Button, Chart, type ChartProps, Figures, IconButton, Ident, Legend, Menu, MenuCheck, MenuItem, Parts, Ranks, type Ranked, type RankHead, Reached, Read, type Figure, type Kind, type Span, Tabs, Tag, ThingMenu, type Reading } from "../kit/index.ts";
import { toOf } from "@web/lib/subject.ts";
import { endsOf, stepsOf } from "@web/lib/reached.ts";
import { Go } from "../shell/go.tsx";
import { type Fact, factRead, stay } from "./words.tsx";

type Periods = readonly [now: string, before: string];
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
/** The one that is no part of the list until it is asked for. */
const APART: WebFigureName = "signedIn";

/** The figures of the period, one of which is drawn beside them. */
export function WebFigures({ data, value, onChange, periods: [, before], isCompared, onCompare }: { data: WebOverview | undefined; value: WebFigureName; onChange: (value: WebFigureName) => void; periods: Periods; /** The same hours of the period before are drawn too. */ isCompared: boolean; onCompare: (is: boolean) => void }) {
  const said = { label: "Visits of this period", list: true, value, onChange: (id: string) => onChange(id as WebFigureName) };
  const names = NAMES.filter((id) => id !== APART || value === APART);
  const figureOf = (id: WebFigureName): Figure => {
    const { value: now, bad, line } = data!.figures[id];
    const { label, say } = FIGURES[id];
    const at = (time: number): Reading | null => { const one = line[Math.floor((time - data!.start) / data!.step)]; return one == null ? null : apart(say(one)); };
    return { id, label, ...(now === null ? { value: "\u2013" } : apart(say(now))), tone: bad ? "bad" : undefined, at };
  };
  return (
    <Block span={3} kind="person" title="Traffic" more={<Menu align="end" trigger={<IconButton kind="quiet" icon="more" label="More of the traffic" />}><MenuCheck on={value === APART} onChange={() => onChange(value === APART ? "views" : APART)}>{FIGURES[APART].label}</MenuCheck><MenuCheck on={isCompared} onChange={() => onCompare(!isCompared)}>{`Compare with ${lowerFirst(before)}`}</MenuCheck></Menu>}>
      {data ? <Figures {...said} figures={names.map(figureOf)} /> : <Figures {...said} waiting figures={names.map((id) => ({ id, label: FIGURES[id].label }))} />}
    </Block>
  );
}

const seriesOf = (id: WebFigureName, figure?: WebFigure): Pick<ChartProps, "kind" | "series"> => ({ kind: FIGURES[id].counts ? "count" : "line", series: [{ id, label: FIGURES[id].label, tone: figure?.bad ? "bad" : 1, values: figure?.line ?? [], fill: true }] });

/** The figure that is chosen. The same hours of the period before are drawn under it when they are asked for. */
export function WebChart({ data, shown, periods: [now, before], isCompared }: { data: WebOverview | undefined; shown: WebFigureName; periods: Periods; isCompared: boolean }) {
  const { label, say } = FIGURES[shown];
  const figure = data?.figures[shown];
  const past = isCompared && figure?.beforeLine.some((value) => value !== null) ? figure.beforeLine : undefined;
  const common = { title: label, height: 229, quiet: true, names: "all" } as const;
  const tag = data && (data.isOneAddress ? <Tag>One address for all</Tag> : data.sample !== null && <Tag tone="quiet">{`${share(data.sample, "short")} of the loads`}</Tag>);
  return (
    <Block span={9} kind="browser" title={label} tag={tag} actions={past ? <Legend of={[{ id: "now", label: now, bad: figure?.bad }, { id: "before", label: before, as: "before" }]} /> : <ButtonLink kind="act" render={<Go to="/web/visits" />}>All visits</ButtonLink>}>
      {data ? <Chart key={shown} {...common} start={data.start} step={data.step} format={say} before={past && { name: before, values: past }} {...seriesOf(shown, figure)} /> : <Chart waiting {...common} {...seriesOf(shown)} />}
    </Block>
  );
}

type PageList = "seen" | "arrived" | "left";
const LISTS: readonly { value: PageList; label: string }[] = [{ value: "seen", label: "Seen" }, { value: "arrived", label: "Arrived on" }, { value: "left", label: "Left from" }];
const PAGE_HEADS: readonly RankHead[] = [{ label: "Visits", width: 48 }, { label: "Views", width: 96, roomy: true }, { label: "Time", width: 104, roomy: true }];
const PAGES = 10;

export function WebPages({ data, on, onOnly }: { data: WebOverview | undefined; on?: string; onOnly: (page: string) => void }) {
  const [list, setList] = useState<PageList>("seen");
  const [isWhole, setWhole] = useState(false);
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
    figures: [count(one.visits), count(one.views), one.time === null ? "\u2013" : stay(one.time)],
  }));
  if (rest) rows!.push({ id: "rest", name: times(rest, isWhole ? "other page" : "more page"), share: 0, figures: [], isRest: true });
  return (
    <Block span={7} kind="browser" title="Pages" tabs={<Tabs label="Which pages" tabs={LISTS} value={list} onChange={setList} />}>
      <Ranks label="Pages" title="Page" whole heads={PAGE_HEADS} rows={rows} on={shown?.filter(({ page }) => page === on).map(idOf)[0]} linkOf={(id) => { const { service, page } = shown!.find((one) => idOf(one) === id)!; return <Go {...toOf({ is: "page", service, page })} />; }} onMore={isWhole ? undefined : () => setWhole(true)} menu={(id) => { const one = shown!.find((row) => idOf(row) === id)!; return <ThingMenu of={{ is: "page", service: one.service, page: one.page }} onOnly={() => onOnly(one.page)} />; }} />
    </Block>
  );
}

/** The flow that follows a visit, small. `steps`: how many it had the last time. */
export function WebFlow({ data, steps, onFlow }: { data: WebOverview | undefined; steps: number; onFlow: (id: string) => void }) {
  const flow = data?.flow;
  if (!data || !flow) return <Block span={7} kind="steps" title="Flow"><Reached label="Flow" high={12} steps={undefined} waiting={steps} /></Block>;
  const { id, title, drop } = flow;
  const link = toOf({ is: "flow", id });
  return (
    <Block span={7} kind="steps" tone={drop ? "bad" : undefined} title={title} link={<Go {...link} />} tag={drop && <Tag>{`Drop at ${drop}`}</Tag>} actions={<>{data.flows.length > 0 && <Menu align="end" trigger={<Button kind="quiet" caret>Others</Button>}>{data.flows.map((one) => <MenuItem key={one.id} onSelect={() => onFlow(one.id)}>{one.title}</MenuItem>)}</Menu>}<ButtonLink render={<Go {...link} />}>Open flow</ButtonLink></>}>
      <Reached label={title} high={12} ends={endsOf(flow.steps[0]!, flow.clock)} steps={stepsOf(flow.steps, flow.clock, "visit")} />
    </Block>
  );
}

type Tab = { fact: VisitFact; label: string; rows: (data: WebOverview) => WebRows };
const none = ({ value }: WebRow) => value !== "";
/** How many of a list are shown before all of them are asked for. */
const FIRST_ROWS = 3;
/** Where people came from, with what and from where: what they share, and with `end` how many of them came to the end of the flow. */
function Split({ span, kind, tabs: all, data, end = null, few = FIRST_ROWS, only, onOnly }: { span?: Span; kind: Kind; tabs: readonly [Tab, ...Tab[]]; data: WebOverview | undefined; /** "Paid": the last column. */ end?: string | null; few?: number; only?: VisitOnly; onOnly: (fact: Fact, value: string | undefined) => void }) {
  const [at, setAt] = useState<string>(all[0].fact);
  const [open, setOpen] = useState<string | null>(null);
  const tab = all.find(({ fact }) => fact === at) ?? all[0];
  const { fact, label } = tab;
  const its = data && tab.rows(data);
  const known = its && (fact === "campaign" ? its.rows.filter(none) : its.rows);
  const isWhole = open === fact;
  const many = (known?.length ?? 0) + (its?.others?.count ?? 0);
  const visits = data?.figures.visits.value || 1;
  const row = ({ visits: n, done }: Pick<WebRow, "visits" | "done">) => ({ share: n / visits, figures: [count(n), ...(end === null ? [] : [done === null ? "\u2013" : share(done / (n || 1))])] });
  const rows = known?.slice(0, isWhole ? undefined : few).map((one): Ranked => ({ id: `=${one.value}`, name: factRead(fact, one.value), ...row(one) }));
  if (isWhole && its?.others) rows!.push({ id: "rest", name: times(its.others.count, "other"), ...row(its.others), isRest: true });
  const heads: RankHead[] = [{ label: "Visits", width: 60 }, ...(end === null ? [] : [{ label: end, width: Math.min(120, Math.max(58, 16 + end.length * 8)) }])];
  return (
    <Block span={span} kind={kind} title={label} tabs={all.length > 1 ? <Tabs label={label} tabs={all.map((one) => ({ value: one.fact, label: one.label }))} value={fact} onChange={setAt} /> : undefined} actions={many > few && <Button kind="act" onClick={() => setOpen(isWhole ? null : fact)}>{isWhole ? `First ${few}` : `All ${count(many)}`}</Button>}>
      <Ranks key={fact} label={label} whole awaits={few} heads={heads} rows={rows} on={only?.[fact] === undefined ? undefined : `=${only[fact]}`} onPress={(id) => onOnly(fact, only?.[fact] === id.slice(1) ? undefined : id.slice(1))} menu={(id) => <ThingMenu of={{ is: "visits", fact, value: id.slice(1), name: "" }} onOnly={() => onOnly(fact, id.slice(1))} />} empty={fact === "campaign" ? "No campaign in this period" : undefined} />
    </Block>
  );
}

type Only = { data: WebOverview | undefined; only?: VisitOnly; onOnly: (fact: Fact, value: string | undefined) => void };
/** From where and with what. */
export const WebPeople = (props: Only) => (
  <Parts span={5}>
    <Split {...props} kind="country" tabs={[{ fact: "country", label: "Country", rows: (one) => one.country }]} />
    <Split {...props} kind="device" tabs={[{ fact: "device", label: "Device", rows: (one) => one.device }]} />
    <Split {...props} kind="browser" tabs={[{ fact: "browser", label: "Browser", rows: (one) => one.browser }]} />
  </Parts>
);
/** What sent them, and how many of those came to the end of the flow. */
export const WebSources = ({ end, ...props }: Only & { end: string | null }) => <Split {...props} span={5} few={6} end={end} kind="provider" tabs={[{ fact: "from", label: "Came from", rows: (one) => one.from }, { fact: "campaign", label: "Campaigns", rows: (one) => one.campaign }]} />;
