import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Glance, Glimpse, Listed } from "@server/api/boards.ts";
import type { Meaning } from "@server/boards/draw.ts";
import type { PeriodJson } from "../../../sdk/json/index.ts";
import { boardGlanceFn, boardListFn, saveBoardFn } from "@web/fns/boards.ts";
import { useAct, useFn, useScoped } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { Answer, Block, Button, Dialog, Empty, Field, Hole, Measure, Meter, Read, Segmented, Sheet, Sketch, type SketchAxis, type SketchOf, Tabs, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { saidOf } from "../question/drawn.tsx";
import { tickerOf } from "../question/figures.ts";
import { BarNew } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";
import { Import } from "./elsewhere.tsx";
import { kindOf } from "./kind.ts";
import { afterOf } from "./after.ts";
import css from "./list.module.css";

/** The other way to see them, whose table is not loaded for the tiles. */
const Rows = lazy(() => import("./rows.tsx"));

/** Where one is made. A draft is on screen too: only its author sees it. */
type Made = "code" | "custom" | "vigie";
export const madeIn = ({ made }: Pick<Listed, "made">): Made => (made === "code" || made === "vigie" ? made : "custom");
export const MADE = { code: "In code", custom: "Custom", vigie: "Vigie" } as const satisfies Record<Made, string>;
const LONG: Record<PeriodJson, string> = { "15m": "15 min", "1h": "1 h", "6h": "6 h", "24h": "24 h", "7d": "7 days", "30d": "30 days" };
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Its name, or the name of one of its charts. */
const found = (all: readonly Listed[], text: string) => { const words = plain(text).split(/\s+/).filter(Boolean); return all.filter(({ title, by, charts }) => { const said = plain([title, by, ...charts].join(" ")); return words.every((word) => said.includes(word)); }); };

type Coming = Pick<Listed, "by" | "made" | "main" | "period"> & { title?: string; large?: true };
/** Nothing is known of it yet. */
const ONE: Coming = { made: "screen", by: null, main: null };
const FIRST: Coming[] = [{ ...ONE, large: true }, { ...ONE, large: true }, { ...ONE, large: true }, ONE, ONE, ONE];
/** The page of a project that has sent nothing, which has not even those of Vigie. */
const NEW: Coming[] = [...FIRST, ONE, ONE, ONE];
/** As many as a screen shows: the others are under it. */
const SEEN = 12;
const ToCome = ({ all }: { all: readonly Coming[] }) => <Groups all={all} grouped={Boolean(all[0]?.large)} waiting>{(one, i) => <Card key={i} of={one} />}</Groups>;

/** So many of them are drawn large. */
const LARGE = 3;
/** Those someone changed last come first and large. Where all of them were found by a word, or none was made on screen, they are one list. */
function inOrder(shown: readonly Listed[], all: boolean): (Listed & { large?: true })[] {
  const last = all ? shown.filter(({ saved }) => saved).toSorted((a, b) => b.saved! - a.saved!).slice(0, LARGE) : [];
  return last.length < LARGE ? [...shown] : [...last.map((one) => ({ ...one, large: true as const })), ...shown.filter((one) => !last.includes(one))];
}
function Groups<T extends { large?: true }>({ all, grouped, waiting, children }: { all: readonly T[]; grouped: boolean; waiting?: boolean; children: (one: T, i: number) => React.ReactNode }) {
  if (!grouped) return <Sheet>{all.map(children)}</Sheet>;
  return [all.filter(({ large }) => large), all.filter(({ large }) => !large)].map((some, i) => some.length > 0 && <Sheet key={i} name={i ? "Other dashboards" : "Last changed"} count={waiting ? undefined : some.length}>{some.map(children)}</Sheet>);
}

export type Shown = { q?: string; of?: Made; as?: "list" };
export function BoardList({ q = "", of, as, set }: Shown & { set: (next: Shown) => void }) {
  const list = useFn(boardListFn, undefined, { staleTime: 30_000, refetchInterval: false });
  const [making, setMaking] = useState(false);
  const kept = list.data && found(list.data, q);
  const shown = kept && inOrder(kept.filter((one) => !of || madeIn(one) === of), !of && !q);
  const plan = usePlan("dashboards", shown?.slice(0, SEEN).map(({ title, by, made, main, period, large }): Coming => ({ title, by, made, main, period, large })), FIRST);
  const count = (which: Made) => kept?.filter((one) => madeIn(one) === which).length;
  const all = () => set({ q: undefined, of: undefined });
  const tabs = [{ value: "all" as const, label: "All", count: kept?.length }, ...(["code", "custom", "vigie"] as const).filter((which) => !list.data || which === of || list.data.some((one) => madeIn(one) === which)).map((which) => ({ value: which, label: MADE[which], count: count(which) }))];
  const isList = as === "list";
  return (
    <>
      <BarNew onPress={() => setMaking(true)}>New dashboard</BarNew>
      <Block
        list={isList}
        title="Dashboards"
        tabs={<Tabs<Made | "all"> label="Which dashboards" waiting={!list.data && !list.error} tabs={tabs} value={of ?? "all"} onChange={(next) => set({ of: next === "all" ? undefined : next })} />}
        actions={<>
          <Field label="Find a dashboard" hideLabel icon="search" type="search" shortcut="/" placeholder="Find a dashboard" value={q} onValueChange={(next: string) => set({ q: next || undefined })} />
          <Segmented label="Shown as" options={[{ value: "grid", label: "Grid" }, { value: "list", label: "List" }]} value={as ?? "grid"} onChange={(next) => set({ as: next === "list" ? next : undefined })} />
        </>}
      >
        {isList && <Suspense fallback={null}><Rows of={list} rows={shown} empty={list.data?.length ? <Unmatched text={q || undefined} onClear={all} /> : <Empty kind="boards">No dashboard yet</Empty>} /></Suspense>}
      </Block>
      {!isList && (
        <Answer of={list} waiting={<ToCome all={plan} />}>
          {(every) => {
            if (!every.length) return <Empty kind="boards" behind={<Sheet>{NEW.map((one, i) => <Card key={i} of={one} />)}</Sheet>}>No dashboard yet</Empty>;
            if (!shown?.length) return <Unmatched text={q || undefined} onClear={all} />;
            return <Groups all={shown} grouped={Boolean(shown[0]?.large)}>{(one) => <Board key={one.to} of={one} />}</Groups>;
          }}
        </Answer>
      )}
      {making && <NewBoard onClose={() => setMaking(false)} />}
    </>
  );
}

function Board({ of }: { of: Listed & { large?: true } }) {
  const place = useRef<HTMLDivElement>(null);
  const seen = useSeen(place);
  const { data, isError } = useScoped(boardGlanceFn, { id: of.to }, { enabled: seen && of.made !== "draft", staleTime: 60_000, refetchInterval: false });
  const none = data && !data.main && !data.figures.length;
  return <Card place={place} of={of} glance={data} says={isError ? "No answer" : none ? "None in this period" : of.made === "draft" ? "Not saved yet" : undefined} />;
}
/** One dashboard: what it is called, its first two figures, and its first chart. `says`: why it has no figures. */
function Card({ of: { title, by, made, main, period, large, ...of }, glance, says, place }: { of: Coming & { to?: string }; glance?: Glance; says?: string; place?: React.Ref<HTMLDivElement> }) {
  const now = useNow();
  const isWrong = glance?.main?.is === "curve" && glance.main.bad;
  const bad = isWrong || glance?.figures.some((one) => one.bad);
  const height = large ? 138 : 62;
  /** What stands over its chart, now or the last time. */
  const over = usePlan<"figure" | "words" | "nothing">(`card ${title}`, glance && (glance.figures.length ? "figure" : says ? "words" : "nothing"), "figure");
  const figures = glance?.figures.map(({ title: name, value, means, bad: isBad }) => ({ bad: isBad, value: value === null ? "–" : tickerOf(means)(value), unit: value === null ? undefined : unitOf(name, means), label: afterOf(name, value, means) })) ?? [];
  return (
    <Block span={4} kind={main ? kindOf(main) : "boards"} tone={bad ? "bad" : undefined} title={title ?? <Hole w={96} />} link={of.to ? <Go to={of.to} /> : undefined} tag={made === "draft" ? <Tag tone="quiet">Draft</Tag> : undefined} meta={title && (by ?? MADE[madeIn({ made })])} actions={period && <span>{LONG[period]}</span>}>
      <div ref={place} className={css.card} data-large={large}>
        <div className={css.figures}>{says ? <p>{says}</p> : !glance ? (over === "figure" ? <Measure /> : over === "words" && <p><Hole w={132} /></p>) : figures.length > 0 && <Measure {...figures[0]!} also={figures[1]} />}</div>
        {says ? <Sketch of={NONE} height={height} /> : glance?.main?.is === "list" ? <Ranked of={glance.main} many={large ? 7 : 4} /> : glance?.main ? <Sketch of={sketchOf(glance.main)} axis={large ? axisOf(glance.main, now) : undefined} height={height} bad={isWrong} /> : !glance && (main?.as === "top" || main?.as === "table") ? <RankedToCome many={large ? 7 : 4} /> : <Sketch of={glance && NONE} height={height} />}
      </div>
    </Block>
  );
}
/** The line that everything would stand on. */
const NONE: SketchOf = { is: "moments", values: [] };
/** A share, a time and money are written with theirs. */
const unitOf = (name: string, means: Meaning) => { const { kind, unit } = saidOf(name, means); return unit === "%" || kind === "duration" || kind === "money" ? undefined : unit; };

const axisOf = (main: Exclude<Glimpse, { is: "list" }>, now: number): SketchAxis => ({ start: main.start, step: main.step, isNow: main.start + ((main.is === "sizes" ? main.moments : main.values).length + 1) * main.step > now, format: main.is === "sizes" ? String : tickerOf(main.means) });

/** So many moments still are columns with air between them. */
const COLUMNS_SEEN = 16;
/** One moment in four, or fewer, had something. */
const RARE = 0.25;
/** The drawing that stands for its first chart: what counts is counted, what goes up and down is a line, and what never went wrong is calm. */
function sketchOf(main: Exclude<Glimpse, { is: "list" }>): SketchOf {
  if (main.is === "sizes") return { is: "cloud", moments: main.moments, slow: main.slow };
  const { as, values, parts, counts, failing } = main;
  const had = values.filter(Boolean).length;
  if (failing && !had) return { is: "calm", many: values.length };
  if (failing) return { is: "columns", values, bad: values.map((value) => value ?? 0) };
  if (parts) return { is: "columns", values, bad: parts };
  if (counts && had > 0 && had <= values.length * RARE) return { is: "moments", values };
  if (counts && (as === "bars" || values.length <= COLUMNS_SEEN)) return { is: "columns", values };
  return { is: "steps", values, usual: counts ? undefined : usualOf(values) };
}
/** Where a level stands most of the time. One that hardly moves is its own line. */
function usualOf(values: readonly (number | null)[]) {
  const known = values.filter((value) => value !== null).toSorted((a, b) => a - b);
  const [middle, highest] = [known[known.length >> 1], known.at(-1)];
  return middle !== undefined && highest! > middle * 1.15 ? middle : undefined;
}
const RankedToCome = ({ many }: { many: number }) => <ul data-wait="" aria-hidden="true">{Array.from({ length: many }, (_, i) => <li key={i}><Hole w={48 + ((i * 37) % 41)} /><Hole w="100%" as="bar" /><b><Hole w={28} /></b></li>)}</ul>;
function Ranked({ of: { rows, means }, many }: { of: Extract<Glimpse, { is: "list" }>; many: number }) {
  const most = Math.max(...rows.map(({ value }) => value ?? 0)) || 1;
  const write = (value: number | null) => (value === null ? "–" : tickerOf(means)(value));
  return <ul>{rows.slice(0, many).map(({ label, value }) => <li key={label}><span title={label}><Read>{label}</Read></span><Meter value={value ?? 0} of={most} label={`${label} ${write(value)}`} /><b>{write(value)}</b></li>)}</ul>;
}

/** Asked only once it comes into view: a list may hold a hundred. */
function useSeen(of: React.RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !of.current) return;
    const watch = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) setSeen(true); }, { rootMargin: "200px" });
    watch.observe(of.current);
    return () => watch.disconnect();
  }, [seen, of]);
  return seen;
}

function NewBoard({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const save = useAct(saveBoardFn);
  const go = useGo();
  const make = () => {
    if (save.isPending) return;
    if (!name.trim()) return setTried(true);
    save.mutate({ title: name }, { onSuccess: ({ id }) => go(`/dashboards/${id}`, { edit: true }), onError: refused });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} kind="boards" title="New dashboard" actions={<><Import /><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={save.isPending} onClick={make}>Create</Button></>}>
      <Field label="Name" value={name} error={tried && !name.trim() ? "Give it a name" : undefined} onValueChange={(next: string) => setName(next)} onEnter={make} />
    </Dialog>
  );
}
