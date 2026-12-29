import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useMemo } from "react";
import { z } from "@web/lib/search.ts";
import { homeFiguresFn, homeMachinesFn, homeNeedsFn, homeQueuesFn, homeReleaseFn, homeRouteFn } from "@web/fns/home.ts";
import { useFn, useScoped } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScope } from "@web/lib/scope.ts";
import { AGAINST, LISTS, SHOWN, type Shown } from "../home/choices.ts";
import { eventsOf } from "../home/events.ts";
import { LongestWait, MachineCharts, type Part, partsOf } from "../home/charts.tsx";
import { figuresOf, FIRST, HomeChart, HomeFigures, JobsChart, OF_A_ROUTE } from "../home/figures.tsx";
import css from "../home/home.module.css";
import { Issues } from "../home/issues.tsx";
import { FIRST_ROWS, type NeedPlan, Now, plansOf } from "../home/now.tsx";
import { Answer, Block, ButtonLink, ChartGroup, Chip, Hole, Room, usePlan, type Asked, type ChartEvent, type TimeSpan } from "../kit/index.ts";
import { Screen } from "../kit/slot.tsx";
import { Go } from "../shell/go.tsx";

const search = z.object({
  /** The figure the big chart draws. */
  show: z.enum(SHOWN).optional().catch(undefined),
  list: z.enum(LISTS).optional().catch(undefined),
  /** The other day everything is held against. Last week when it is not said: a Monday is not a Sunday. */
  vs: z.enum(AGAINST).optional().catch(undefined),
  /** The endpoint it is narrowed to: "POST /v1/orders". */
  route: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: Home });

/** The lists bring the tables with them, and what is said before the first request is seldom said: both come after the first look. */
const Nothing = lazy(() => import("../shell/nothing.tsx").then((all) => ({ default: all.Nothing })));
const Slowest = lazy(() => import("../home/lists.tsx").then((all) => ({ default: all.Slowest })));
const Waiting = lazy(() => import("../home/work.tsx").then((all) => ({ default: all.Waiting })));

/** Asks nothing, and nothing comes. */
const STILL: Asked<never> = { data: undefined, error: null, isFetching: false, dataUpdatedAt: 0, refetch: () => {} };

function Home() {
  const { at: { show, list = "routes", route, vs: against = "week" }, step } = useAddress(Route);
  const { from, to: end, custom, env, params } = useScope();
  const now = useNow();
  const figures = useScoped(homeFiguresFn, { against });
  // What needs somebody needs them now, whatever period is looked at.
  const needs = useFn(homeNeedsFn, custom ? { ...params, from: now - 6 * 3_600_000, to: now } : params);
  const queues = useScoped(homeQueuesFn, {});
  const machines = useScoped(homeMachinesFn, {});
  // Read once the figures are there: it is a word of the header, and looks further back than the page.
  const release = useFn(homeReleaseFn, { env, to: custom ? end : undefined }, { enabled: figures.data !== undefined, staleTime: 60_000, refetchInterval: false });
  const [method = "", path = ""] = route?.split(" ") ?? [];
  const one = useScoped(homeRouteFn, { method, route: path, against }, { enabled: path !== "" });
  const events = useMemo<ChartEvent[]>(() => [...(figures.data?.releases ?? []).map(({ version, at }) => ({ at, label: shortRelease(version) })), ...(machines.data ? eventsOf(machines.data) : [])].toSorted((a, b) => a.at - b.at), [figures.data, machines.data]);
  const zoom = useCallback((span: TimeSpan | null) => step(span ? { from: Math.round(span[0]), to: Math.round(span[1]) } : { from: undefined, to: undefined }), [step]);

  const { data } = figures;
  const isEmpty = data !== undefined && !data.any && machines.data?.cpu.length === 0;
  // Until it is known that something came, an answer without anything in it is not a plan to keep.
  const has = data !== undefined && (data.any || (machines.data?.cpu.length ?? 0) > 0);
  // What this app has, so which blocks there are. An empty period says nothing of the next one.
  const plan = usePlan("home figures", has ? figuresOf(data) : undefined, FIRST);
  // What the app counts of its own has its name in the answer only.
  const ids = data && !data.totals.own ? plan.filter((id) => id !== "own") : plan;
  const urgent = usePlan<NeedPlan[]>("home needs rows", has && needs.data ? plansOf(needs.data.needs) : undefined, FIRST_ROWS);
  // The first visit: nobody can say yet how many rows it will have, so on a phone, where it is over the rest, the rest is drawn once it is known.
  const isGuessed = urgent === FIRST_ROWS && needs.isPending;
  const works = usePlan("home works", !has ? undefined : queues.data && (data.totals.finished + data.totals.failedJobs > 0 || queues.data.queues.length > 0), true);
  const parts = usePlan<Part[]>("home machines", !has ? undefined : machines.data && partsOf(machines.data), ["cpu", "memory", "connections", "delay"]);

  const shown: Shown = show && ids.includes(show) ? show : ids[0]!;
  const narrowed = path !== "" && OF_A_ROUTE.includes(shown);
  const routeData = one.data?.method === method && one.data.route === path ? one.data : undefined;
  /** `still`: nothing will come, and the page only says what it would be. */
  const page = (still: boolean) => {
    const waiting = <Block span={4} names kind="queue" title="Waiting now"><Room label="Queues" most={5} /></Block>;
    const slowest = <Block span={8} title="Routes" actions={<ButtonLink kind="quiet" render={<Go to="/services/routes" />}>All <Hole w={18} /></ButtonLink>}><Room label="Routes" most={6} tall /></Block>;
    const its = still ? undefined : data;
    return (
      <ChartGroup period={[from, end]} events={events} now={custom ? undefined : end} onZoom={zoom}>
        <Screen
          of={{ screen: "home", id: "home" }}
          blocks={{
            chart: (
              <div className={css.top} data-alone={ids.length < 2 || undefined}>
                <HomeChart against={against} onAgainst={(day) => step({ vs: day === "week" ? undefined : day })} data={its} shown={shown} release={still ? null : release.data} route={narrowed ? (routeData ?? null) : null} of={still ? STILL : its && narrowed ? { ...one, data: routeData } : figures} chip={narrowed && <Chip onRemove={() => step({ route: undefined })}>{route!}</Chip>} />
                {ids.length > 1 && <HomeFigures data={its} ids={ids} shown={shown} onChange={(next) => step({ show: next === ids[0] ? undefined : next })} />}
              </div>
            ),
            now: <div className={css.now} data-guessed={(isGuessed && !still) || undefined}><Now of={still ? STILL : needs} plan={urgent} to={custom ? now : end} /></div>,
            routes: still ? slowest : <Suspense fallback={slowest}><Slowest against={against} list={list} onList={(next) => step({ list: next === "routes" ? undefined : next })} route={route ?? null} onService={(svc) => step({ svc })} onRoute={(id) => step({ route: id ?? undefined, ...(id && !OF_A_ROUTE.includes(shown) ? { show: undefined } : {}) })} /></Suspense>,
            issues: <Issues key={env} still={still} />,
            jobs: works && (
              <>
                {still ? waiting : <Suspense fallback={waiting}><Waiting of={queues} /></Suspense>}
                <Block span={4} kind="clock" title="Longest wait">{still ? <LongestWait data={undefined} /> : <Answer of={queues} waiting={<LongestWait data={undefined} />}>{(found) => <LongestWait data={found} />}</Answer>}</Block>
                <Block span={4} kind="run" title="Jobs finished"><JobsChart data={its} /></Block>
              </>
            ),
            machines: still ? <MachineCharts data={undefined} parts={parts} /> : <Answer of={machines} waiting={<MachineCharts data={undefined} parts={parts} />}>{(found) => <MachineCharts data={found} parts={parts} />}</Answer>,
          }}
        />
      </ChartGroup>
    );
  };
  if (isEmpty) return <Suspense fallback={page(true)}><Nothing {...(data.works ? { one: "request or job", part: "work" } : { part: "event" })} kind="home" waiting={page(true)} page={page(false)} /></Suspense>;
  return page(false);
}
