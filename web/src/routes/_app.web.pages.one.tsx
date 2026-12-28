import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import type { OnePage } from "@server/api/pages.ts";
import { onePageFn, pageSeenFn } from "@web/fns/pages.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorStatus, useFn, useScoped } from "@web/lib/api.ts";
import { count, length, moved, read, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, Chart, ChartGroup, Figures, Hole, MenuItem, ObjectHeader, Parts, Sheet, Tag, usePlan, ThingMenu, type Figure, type FigureToCome } from "../kit/index.ts";
import { Brought, type Did, namesOf } from "../services/brought.tsx";
import { arrow, was } from "../services/plan.ts";
import { PageName } from "../shell/bar.tsx";
import { Go, useGo, useZoom } from "../shell/go.tsx";
import { OneThing } from "../shell/one-thing.tsx";
import { failedOf, faultSaid, isVital, Load, matters, NAMES, PageTag, PartBlocks, partsOf, saidOf, SeenOn, toCome, type PartToCome } from "../web/page.tsx";
import { ABOUT, type About } from "../web/search.ts";
import { useState } from "react";

const search = z.object({ service: z.string().catch(""), page: z.string().catch(""), about: z.enum(ABOUT).optional().catch(undefined) });
export const Route = createFileRoute("/_app/web/pages/one")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: One });

/** What stands on the page of a page, for the next time it waits. */
type Plan = { figures: FigureToCome[]; about: About; parts: Partial<Record<About, PartToCome[]>>; load: boolean; tag: boolean; act: boolean; seen: number; release: string[] };
const FIRST: Plan = { figures: ABOUT.map((id) => ({ id, label: NAMES[id] })), about: "press", parts: { press: [{ kind: "module", title: "Clicks", waits: 3 }] }, load: true, tag: false, act: false, seen: 3, release: [] };
const planOf = (page: OnePage): Plan => ({
  figures: figuresOf(page).map(({ id, label, note }) => ({ id, label, ...(note && { note: true as const }) })), about: matters(page),
  parts: Object.fromEntries(ABOUT.map((about) => [about, toCome(partsOf(page, about))])),
  load: page.load !== null, tag: page.fault !== null, act: page.issues.length > 0, seen: page.visitors.length, release: namesOf(didOf(page)),
});

/** What the last release did to each of its figures. */
function didOf({ release, fault }: OnePage): Did | null {
  if (!release) return null;
  const all = (["errors", "paint", "press", "shift"] as const).filter((about) => about === "errors" || (release[about] !== null && release.before[about] !== null));
  return { version: release.version, at: release.at, did: all.map((about) => [NAMES[about], arrow(faultSaid(about, release.before), faultSaid(about, release)), fault === about] as const) };
}

const LIMIT = { press: { value: 200, label: "200 ms" }, paint: { value: 2_500, label: "2.5 s" }, shift: { value: 0.1, label: "0.1" } };

const MONTH = 30 * 86_400_000;
function One() {
  const { at: { service, page, about: chosen }, step } = useAddress(Route);
  const { from, to, custom, params } = useScope();
  const [zoom, go] = [useZoom(), useGo()];
  const asked = useScoped(onePageFn, { service, page });
  const plan = usePlan("page", asked.data && planOf(asked.data), FIRST);
  // Nobody came in the period: what stands under its name is of the last month, and says so.
  const [now] = useState(() => Date.now());
  const month = useFn(onePageFn, { ...params, service, page, from: now - MONTH, to: now }, { enabled: asked.data === undefined && errorStatus(asked.error) === 404, refetchInterval: false, staleTime: Infinity });
  const about = chosen ?? (asked.data || !month.data ? plan.about : matters(month.data));
  const file = (its: OnePage | undefined, known: object | undefined) => {
    const isStill = known !== undefined && !its;
    // What was wrong in the month is not wrong now.
    const shown = its ?? (isStill && month.data ? { ...month.data, fault: null } : undefined);
    const over = isStill ? "30 days" : undefined;
    const isLost = isStill && month.isError;
    // Of the releases the one that broke it is drawn, and the others are said under the cursor.
    const events = its?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...((its.since ?? (its.fault ? its.now : null))?.version === version && { tone: "bad" as const }) }));
    const parts = shown ? partsOf(shown, about) : (plan.parts[about] ?? []);
    const after = (title: string) => title === "Clicks with no answer";
    const common = { label: "This page", value: about, onChange: (next: string) => step({ about: next === plan.about ? undefined : (next as About) }) };
    const issue = its?.issues[0];
    return (
      <ChartGroup key={`${service} ${page}`} period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader
          kind="browser"
          tone={its?.fault ? "bad" : undefined}
          name={page}
          mono
          tag={its ? (its.fault === "errors" ? <Tag>{times(Math.round(its.views * its.failed), "error")}</Tag> : <PageTag page={its} />) : !known && plan.tag && <Hole w={72} />}
          menu={<ThingMenu of={{ is: "page", service, page }} isOpen kind="secondary" alert={its && { to: "/alerts/new", search: { rule: alertOn(its), name: `${NAMES[matters(its)]} of ${page}` } }}><MenuItem onSelect={() => go(toOf({ is: "service", name: service }).to)}>Open service</MenuItem></ThingMenu>}
          actions={
            its ? issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: issue.fp })} />}>Open issue</ButtonLink> : !known && plan.act && <Hole w={96} as="control" />
          }
          facts={its ? <Figures {...common} figures={figuresOf(its)} /> : <Figures {...common} waiting figures={plan.figures} />}
        />
        <Sheet fills>
          <Parts span={8}>
            <Block fills kind="chart" title={about === "errors" ? "Errors" : NAMES[about]}><Plot page={its} about={about} /></Block>
            {!isLost && (shown ? shown.load !== null : plan.load) && <Load page={shown} over={over} />}
          </Parts>
          <Parts span={4}>
            {!isLost && (
              <>
                <PartBlocks parts={parts.filter(({ title }) => !after(title))} over={over} />
                <SeenOn page={shown} about={about} waiting={plan.seen} over={over} />
                <PartBlocks parts={parts.filter(({ title }) => after(title))} over={over} />
              </>
            )}
            <Brought fills of={its && didOf(its)} waiting={known ? [] : plan.release} />
          </Parts>
        </Sheet>
      </ChartGroup>
    );
  };
  return <><PageName>{page}</PageName><OneThing of={asked} fn={pageSeenFn} asks={{ service, page }} last={({ last }) => last}>{file}</OneThing></>;
}

/** Those that something was heard of: a page that is not measured is counted, and no more. */
function figuresOf(page: OnePage): Figure[] {
  const { series, start, fault, now, before } = page;
  const over = (values: readonly (number | null)[], say: (value: number) => string) => (time: number) => { const value = values[Math.floor((time - start) / page.step)]; return value === null || value === undefined ? null : { value: say(value) }; };
  return ABOUT.flatMap((id): Figure[] => {
    // Beside the figure of the whole period, what it was before the release that broke it.
    const note = id === "paint" && fault !== id && page.load?.firstPaint ? `first ${length(page.load.firstPaint)}` : fault !== id || !now ? undefined : before ? was(faultSaid(id, before), faultSaid(id, now)) : `${faultSaid(id, now)} now`;
    const said = { id, label: NAMES[id], tone: fault === id ? ("bad" as const) : undefined, note };
    if (id === "views") return [{ ...said, value: count(page.views), at: over(series.views, count) }];
    if (id === "errors") return [{ ...said, ...read(failedOf(page.failed)), at: over(series.failed, count) }];
    // Safari and Firefox do not see what moves: that they came is no reason to say that nothing did.
    if (page[id] === null) return id === "shift" && (page.press !== null || page.paint !== null) ? [{ id, label: NAMES[id], value: "–", note: "Not measured" }] : [];
    return [{ ...said, ...read(saidOf(id, page[id])), at: over(series[id], (value) => saidOf(id, value)) }];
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
  const common = { title: NAMES[about], height: 220, names: true };
  const drawn = about === "views" ? { kind: "count" as const, quiet: true, series: [{ id: "views", label: "Views", tone: 1 as const, values: series?.views ?? [] }] }
    : about === "errors" ? { kind: "count" as const, quiet: true, series: [{ id: "failed", label: "Views with an error", tone: "bad" as const, values: series?.failed ?? [] }] }
    : { kind: "line" as const, quiet: true, series: [{ id: about, label: NAMES[about], tone: 1 as const, values: series?.[about] ?? [], whole: page?.[about], fill: true }] };
  if (!page) return <Chart waiting {...common} {...drawn} />;
  return <Chart {...common} {...drawn} start={start} step={step} {...(isVital(about) && { format: about === "shift" ? moved : length, limit: fault === about ? { ...LIMIT[about], passed: true } : undefined })} />;
}
