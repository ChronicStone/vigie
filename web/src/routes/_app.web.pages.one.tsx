import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import type { OnePage } from "@server/api/pages.ts";
import { onePageFn } from "@web/fns/pages.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { count, length, moved } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Chart, ChartGroup, Figures, Hole, ObjectHeader, Split, usePlan, ThingMenu, type Figure, type FigureToCome } from "../kit/index.ts";
import { arrow } from "../services/plan.ts";
import { PageName } from "../shell/bar.tsx";
import { Go, useZoom } from "../shell/go.tsx";
import { failedOf, faultSaid, isVital, Load, matters, NAMES, PageTag, PartBlocks, partsOf, saidOf, toCome, type PartToCome } from "../web/page.tsx";
import { ABOUT, type About } from "../web/search.ts";

const search = z.object({ service: z.string().catch(""), page: z.string().catch(""), about: z.enum(ABOUT).optional().catch(undefined) });
export const Route = createFileRoute("/_app/web/pages/one")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: One });

/** What stands on the page of a page, for the next time it waits. */
type Plan = { figures: FigureToCome[]; about: About; parts: Partial<Record<About, PartToCome[]>>; load: boolean; tag: boolean; act: boolean };
const FIRST: Plan = { figures: ABOUT.map((id) => ({ id, label: NAMES[id], trend: true })), about: "press", parts: { press: [{ kind: "module", title: "Clicks", waits: 3 }, { kind: "person", title: "Visitors", waits: 2 }] }, load: true, tag: false, act: false };
const planOf = (page: OnePage): Plan => ({
  figures: figuresOf(page).map(({ id, label }) => ({ id, label, trend: true })), about: matters(page),
  parts: Object.fromEntries(ABOUT.map((about) => [about, toCome(partsOf(page, about))])),
  load: page.load !== null, tag: page.fault !== null, act: page.issues.length > 0,
});

const LIMIT = { press: { value: 200, label: "200 ms" }, paint: { value: 2_500, label: "2.5 s" }, shift: { value: 0.1, label: "0.1" } };

function One() {
  const { at: { service, page, about: chosen }, step } = useAddress(Route);
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const asked = useScoped(onePageFn, { service, page });
  const plan = usePlan("page", asked.data && planOf(asked.data), FIRST);
  const about = chosen ?? plan.about;
  const file = (its: OnePage | undefined) => {
    const events = its?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...(its.since?.version === version && { tone: "bad" as const }) }));
    const common = { label: "This page", value: about, onChange: (next: string) => step({ about: next === plan.about ? undefined : (next as About) }) };
    const issue = its?.issues[0];
    return (
      <ChartGroup key={`${service} ${page}`} period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader
          kind="browser"
          tone={its?.fault ? "bad" : undefined}
          name={page}
          mono
          tag={its ? <PageTag page={its} /> : plan.tag && <Hole w={72} />}
          menu={<ThingMenu of={{ is: "page", service, page }} isOpen kind="secondary" alert={its && { to: "/alerts/new", search: { rule: alertOn(its), name: `${NAMES[matters(its)]} of ${page}` } }} />}
          actions={<>
            <ButtonLink render={<Go to="/web/visits" search={{ only: { page } }} />}>Visits</ButtonLink>
            {its ? issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: issue.fp })} />}>Open issue</ButtonLink> : plan.act && <Hole w={96} as="control" />}
          </>}
          facts={its ? <Figures {...common} figures={figuresOf(its)} /> : <Figures {...common} waiting figures={plan.figures} />}
        >{service}</ObjectHeader>
        <Split label="Around this page" rail={<PartBlocks parts={its ? partsOf(its, about) : (plan.parts[about] ?? [])} />}>
          <Block kind="chart" title={NAMES[about]}><Plot page={its} about={about} /></Block>
          {plan.load && <Load page={its} />}
        </Split>
      </ChartGroup>
    );
  };
  return <><PageName>{page}</PageName><Answer of={asked} waiting={file(undefined)}>{file}</Answer></>;
}

/** Those that something was heard of: a page that is not measured is counted, and no more. */
function figuresOf(page: OnePage): Figure[] {
  const { series, start, fault, now, before } = page;
  const read = (values: readonly (number | null)[], say: (value: number) => string) => (time: number) => { const value = values[Math.floor((time - start) / page.step)]; return value === null || value === undefined ? null : { value: say(value) }; };
  return ABOUT.flatMap((id): Figure[] => {
    // The tag of the page names the release that is judged; here is what it does, beside the whole period.
    const note = fault !== id || !now ? undefined : before ? arrow(faultSaid(id, before), faultSaid(id, now)) : `${faultSaid(id, now)} now`;
    const said = { id, label: NAMES[id], tone: fault === id ? ("bad" as const) : undefined, note };
    if (id === "views") return [{ ...said, value: count(page.views), trend: series.views.slice(0, -1), at: read(series.views, count) }];
    if (id === "errors") return [{ ...said, value: failedOf(page.failed), trend: series.failed, at: read(series.failed, count) }];
    // Safari and Firefox do not see what moves: that they came is no reason to say that nothing did.
    if (page[id] === null) return id === "shift" && (page.press !== null || page.paint !== null) ? [{ id, label: NAMES[id], value: "–", note: "Not measured" }] : [];
    return [{ ...said, value: saidOf(id, page[id]), trend: series[id], at: read(series[id], (value) => saidOf(id, value)) }];
  });
}

/** Views over the limit of what is wrong, or of a press when nothing is. */
function alertOn(of: OnePage) {
  const { service, page } = of;
  const about = matters(of);
  const here = `service:${service} route:"${page}"`;
  const over = { press: "vitals.inp>200", paint: "vitals.lcp>2500", shift: "vitals.cls>0.1" };
  return { when: { source: "log-count", where: {}, search: about === "errors" ? `operation:page.failed ${here}` : ["operation:page.viewed", here, isVital(about) && over[about]].filter(Boolean).join(" ") }, window: "10m" };
}

function Plot({ page, about }: { page: OnePage | undefined; about: About }) {
  const { series, start = 0, step = 60_000, fault } = page ?? {};
  const common = { title: NAMES[about], height: 220, names: "all" as const };
  const drawn = about === "views" ? { kind: "count" as const, series: [{ id: "views", label: "Views", tone: 1 as const, values: series?.views ?? [] }] }
    : about === "errors" ? { kind: "bars" as const, series: [{ id: "failed", label: "Views with an error", tone: "bad" as const, values: series?.failed ?? [] }] }
    : { kind: "line" as const, quiet: true, series: [{ id: about, label: NAMES[about], tone: 1 as const, values: series?.[about] ?? [], whole: page?.[about], fill: true }] };
  if (!page) return <Chart waiting {...common} {...drawn} />;
  return <Chart {...common} {...drawn} start={start} step={step} {...(isVital(about) && { format: about === "shift" ? moved : length, limit: fault === about ? { ...LIMIT[about], passed: true } : undefined })} />;
}
