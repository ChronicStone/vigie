import { useEffect, useRef, useState } from "react";
import type { Glance, Listed } from "@server/api/boards.ts";
import type { Meaning } from "@server/boards/draw.ts";
import type { PeriodJson } from "../../../sdk/json/index.ts";
import { boardGlanceFn, boardListFn, saveBoardFn } from "@web/fns/boards.ts";
import { useAct, useFn, useScoped } from "@web/lib/api.ts";
import { Answer, Block, Button, columnsOf, Compared, Dialog, Empty, Field, Hole, Measure, Named, Read, Segmented, Sheet, StepArea, Table, Tabs, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { saidOf } from "../question/drawn.tsx";
import { tickerOf } from "../question/figures.ts";
import { BarTools } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";
import { Import } from "./elsewhere.tsx";
import { kindOf } from "./kind.ts";
import css from "./list.module.css";

/** Where one is made. A draft is on screen too: only its author sees it. */
export type Made = "code" | "custom" | "vigie";
const madeIn = ({ made }: Pick<Listed, "made">): Made => (made === "code" || made === "vigie" ? made : "custom");
const MADE = { code: "In code", custom: "Custom", vigie: "Vigie" } as const satisfies Record<Made, string>;
const LONG: Record<PeriodJson, string> = { "15m": "15 min", "1h": "1 h", "6h": "6 h", "24h": "24 h", "7d": "7 days", "30d": "30 days" };
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Its name, or the name of one of its charts. */
const found = (all: readonly Listed[], text: string) => { const words = plain(text).split(/\s+/).filter(Boolean); return all.filter(({ title, by, charts }) => { const said = plain([title, by, ...charts].join(" ")); return words.every((word) => said.includes(word)); }); };

type Coming = Pick<Listed, "by" | "made" | "main" | "period"> & { title?: string };
/** Nothing is known of it yet. */
const ONE: Coming = { made: "screen", by: null, main: null };
/** As many as a screen shows: the others are under it. */
const SEEN = 12;
const ToCome = ({ all }: { all: readonly Coming[] }) => <Sheet>{all.map((one, i) => <Card key={i} of={one} />)}</Sheet>;

export type Shown = { q?: string; of?: Made; as?: "list" };
export function BoardList({ q = "", of, as, set }: Shown & { set: (next: Shown) => void }) {
  const list = useFn(boardListFn, undefined, { staleTime: 30_000, refetchInterval: false });
  const [making, setMaking] = useState(false);
  const kept = list.data && found(list.data, q);
  const shown = kept?.filter((one) => !of || madeIn(one) === of);
  const plan = usePlan("dashboards", shown?.slice(0, SEEN).map(({ title, by, made, main, period }): Coming => ({ title, by, made, main, period })), [ONE, ONE, ONE]);
  const count = (which: Made) => kept?.filter((one) => madeIn(one) === which).length;
  const all = () => set({ q: undefined, of: undefined });
  const tabs = [{ value: "all" as const, label: "All", count: kept?.length }, ...(["code", "custom", "vigie"] as const).filter((which) => !list.data || which === of || list.data.some((one) => madeIn(one) === which)).map((which) => ({ value: which, label: MADE[which], count: count(which) }))];
  const make = <Button kind="primary" onClick={() => setMaking(true)}>New dashboard</Button>;
  const isList = as === "list";
  return (
    <>
      <BarTools>{make}</BarTools>
      <Block
        list={isList}
        title="Dashboards"
        tabs={<Tabs<Made | "all"> label="Which dashboards" waiting={!list.data && !list.error} tabs={tabs} value={of ?? "all"} onChange={(next) => set({ of: next === "all" ? undefined : next })} />}
        actions={<>
          <Field label="Find a dashboard" hideLabel icon="search" type="search" shortcut="/" placeholder="Find a dashboard" value={q} onValueChange={(next: string) => set({ q: next || undefined })} />
          <Segmented label="Shown as" options={[{ value: "grid", label: "Grid" }, { value: "list", label: "List" }]} value={as ?? "grid"} onChange={(next) => set({ as: next === "list" ? next : undefined })} />
        </>}
      >
        {isList && <Rows of={list} rows={shown} empty={list.data?.length ? <Unmatched text={q || undefined} onClear={all} /> : <Empty kind="boards" action={make}>No dashboard yet</Empty>} />}
      </Block>
      {!isList && (
        <Answer of={list} waiting={<ToCome all={plan} />}>
          {(every) => {
            if (!every.length) return <Empty kind="boards" behind={<ToCome all={[ONE, ONE, ONE]} />} action={make}>No dashboard yet</Empty>;
            if (!shown?.length) return <Unmatched text={q || undefined} onClear={all} />;
            return <Sheet>{shown.map((one) => <Board key={one.to} of={one} />)}</Sheet>;
          }}
        </Answer>
      )}
      {making && <NewBoard onClose={() => setMaking(false)} />}
    </>
  );
}

const column = columnsOf<Listed>();
const COLUMNS = [
  column.accessor("title", { header: "Name", cell: ({ row: { original: { title, main } } }) => <Named kind={main ? kindOf(main) : "boards"}><>{title}</></Named> }),
  column.accessor((one) => MADE[madeIn(one)], { id: "made", header: "Made", meta: { width: "112px" } }),
  column.accessor(({ by }) => by ?? "", { id: "by", header: "By", meta: { width: "200px", phone: false } }),
  column.accessor(({ charts }) => charts.length, { id: "charts", header: "Charts", meta: { width: "96px", align: "end" } }),
];
function Rows({ of, rows, empty }: { of: Parameters<typeof Answer>[0]["of"]; rows: Listed[] | undefined; empty: React.ReactNode }) {
  const go = useGo();
  return <Table of={of} label="Dashboards" columns={COLUMNS} rows={rows} rowId={({ to }) => to} onOpen={go} empty={empty} />;
}

function Board({ of }: { of: Listed }) {
  const place = useRef<HTMLDivElement>(null);
  const seen = useSeen(place);
  const { data, isError } = useScoped(boardGlanceFn, { id: of.to }, { enabled: seen && of.made !== "draft", staleTime: 60_000, refetchInterval: false });
  return <Card place={place} of={of} glance={data} lost={isError || of.made === "draft"} />;
}
/** One dashboard: what it is called, its first two figures, and one drawing. `lost`: its figures will not come. */
function Card({ of: { title, by, made, main, period, ...of }, glance, lost = false, place }: { of: Coming & { to?: string }; glance?: Glance; lost?: boolean; place?: React.Ref<HTMLDivElement> }) {
  const isWrong = glance?.main?.is === "curve" && glance.main.bad;
  const bad = isWrong || glance?.figures.some((one) => one.bad);
  return (
    <Block span={4} kind={main ? kindOf(main) : "boards"} tone={bad ? "bad" : undefined} title={title ?? <Hole w={96} />} link={of.to ? <Go to={of.to} /> : undefined} tag={made === "draft" ? <Tag tone="quiet">Draft</Tag> : undefined} meta={title && (by ?? MADE[madeIn({ made })])} actions={period && <span>{LONG[period]}</span>}>
      <div ref={place} className={css.card}>
        {(!glance || glance.figures.length > 0) && <div className={css.figures}>{glance ? glance.figures.map(({ title: name, value, means }) => <Measure key={name} value={value === null ? "–" : tickerOf(means)(value)} unit={value === null ? undefined : unitOf(name, means)} label={name} />) : !lost && <Measure />}</div>}
        <div className={css.drawn} data-calm={!isWrong || undefined}>{glance?.main ? <Drawing of={glance.main} height={glance.figures.length ? HIGH : 2 * HIGH - 32} /> : !glance && !lost && <StepArea waiting height={HIGH} />}</div>
      </div>
    </Block>
  );
}
const HIGH = 96;
/** A share, a time and money are written with theirs. */
const unitOf = (name: string, means: Meaning) => { const { kind, unit } = saidOf(name, means); return unit === "%" || kind === "duration" || kind === "money" ? undefined : unit; };
function Drawing({ of, height }: { of: NonNullable<Glance["main"]>; height: number }) {
  if (of.is !== "list") return <StepArea values={of.values} height={height} />;
  const most = Math.max(...of.rows.map(({ value }) => value ?? 0)) || 1;
  return <ul>{of.rows.map(({ label, value }) => <li key={label}><span title={label}><Read>{label}</Read></span><Compared share={(value ?? 0) / most}>{value === null ? "–" : tickerOf(of.means)(value)}</Compared></li>)}</ul>;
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
    if (!name.trim()) return setTried(true);
    save.mutate({ title: name }, { onSuccess: ({ id }) => go(`/dashboards/${id}`, { edit: true }), onError: refused });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} kind="boards" title="New dashboard" actions={<><Import /><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={save.isPending} onClick={make}>Create</Button></>}>
      <Field label="Name" value={name} error={tried && !name.trim() ? "Give it a name" : undefined} onValueChange={(next: string) => setName(next)} onEnter={make} />
    </Dialog>
  );
}
