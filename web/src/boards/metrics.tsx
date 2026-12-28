import { type PointerEvent as Press, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { newId, type Tile } from "../../../server/boards/board.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import type { Meaning } from "@server/boards/draw.ts";
import { tickerOf, writerOf } from "../question/figures.ts";
import { compact } from "../kit/chart/format.ts";
import { asOf, Block, Empty, Field, type Kind, Line, Lines, Pairs, PixelIcon, Read, StepArea } from "../kit/index.ts";
import { also } from "../kit/pick.tsx";
import { metricsFn } from "@web/fns/boards.ts";
import { useFn } from "@web/lib/api.ts";
import { type Around, sentAs } from "../question/use.ts";
import { useDrawn } from "../question/drawn.tsx";
import css from "./builder.module.css";
import { rested } from "@web/lib/follow.ts";
import type { Take } from "./hands.tsx";
import { tileFor } from "./question.ts";

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Everything a chart can show, each with its curve and its figure now. Dragged onto the board, or pressed. */
export function Metrics({ metrics: listed, more, around, shows, onMeet, onTake: take, onAdd: add }: { metrics: readonly Metric[] | undefined; /** These are only the first of them. */ more: boolean; around: Around; /** What the selected chart shows: its row says all there is to say of it. */ shows?: string; /** One of them is used. */ onMeet: (metric: Metric) => void; onTake: Take; onAdd: (tile: Tile) => void }) {
  const [text, setText] = useState("");
  const said = useDeferredValue(text);
  const looks = more && said.trim() !== "";
  const found = useFn(metricsFn, { ...around, q: said.trim() }, { enabled: looks, staleTime: 60_000, refetchInterval: false });
  const metrics = looks && found.data ? found.data.metrics : listed;
  const groups = useMemo(() => {
    // What the server found was looked for in the same words.
    const words = looks && found.data ? [] : plain(said).split(/\s+/).filter(Boolean);
    const all = new Map<string, { label: string; metrics: Metric[] }>();
    for (const metric of metrics ?? []) {
      const here = plain([metric.label, metric.key, metric.group.label, metric.owner, metric.description, ...metric.fields.map(({ label }) => label)].join(" "));
      if (!words.every((word) => here.includes(word))) continue;
      if (!all.has(metric.group.id)) all.set(metric.group.id, { label: metric.group.label, metrics: [] });
      all.get(metric.group.id)!.metrics.push(metric);
    }
    return [...all.entries()];
  }, [metrics, said, looks, found.data]);
  return (
    <Block kind="boards" title="Metrics" actions={<Field label="Find" hideLabel icon="search" placeholder="Find" value={text} onValueChange={(next: string) => setText(next)} />}>
      <div className={css.list} data-list="">
        {!metrics && <Lines label="Metrics" waiting={12} />}
        {groups.map(([id, { label, metrics: inside }]) => {
          const isSent = said.trim() !== "" && inside.some(({ label: name, key }) => also({ label: name, also: sentAs(key) }, said));
          return <Lines key={id} headed={{ count: inside.length }} label={label}>{inside.map((metric) => <Metered key={metric.key} metric={metric} isSent={isSent} isOn={metric.key === shows} onTake={(...taken) => { onMeet(metric); take(...taken); }} onAdd={(tile) => { onMeet(metric); add(tile); }} />)}</Lines>;
        })}
        {metrics && groups.length === 0 && <Empty>None</Empty>}
      </div>
    </Block>
  );
}

/** Letters of a name beside which there is room for a curve. */
const SHORT = 23;
function Metered({ metric, isSent, isOn, onTake, onAdd }: { metric: Metric; /** Under its name, the one it was sent under. */ isSent: boolean; isOn: boolean; onTake: Take; onAdd: (tile: Tile) => void }) {
  const sent = sentAs(metric.key);
  const place = useRef<HTMLLIElement>(null);
  const seen = useSeen(place);
  // It is brought in view when another chart is selected, and only then: a list never moves under the hand.
  useEffect(() => {
    const [one, list] = [place.current, place.current?.closest("[data-list]")];
    if (!isOn || !one || !list) return;
    const [here, room] = [one.getBoundingClientRect(), list.getBoundingClientRect()];
    if (here.top < room.top + 32 || here.bottom > room.bottom) list.scrollTop += here.top - room.top - 32;
  }, [isOn]);
  const [held, setHeld] = useState(false);
  /** The hand went away with it: letting go is no press. */
  const went = useRef(false);
  const tile = useMemo((): Tile => ({ ...tileFor(metric, "-"), as: "number" }), [metric]);
  const { data } = useDrawn(tile, { enabled: seen, staleTime: 60_000, refetchInterval: false });
  const number = data?.drawing.is === "number" ? data.drawing : null;
  const hold = (event: Press) => {
    if (event.button !== 0) return;
    const { nativeEvent: first } = event;
    went.current = false;
    window.addEventListener("pointerup", (end) => { went.current = Math.hypot(end.clientX - first.clientX, end.clientY - first.clientY) >= 4; setTimeout(() => { went.current = false; }); }, { once: true });
    const take = (atOnce: boolean) => {
      setHeld(true);
      for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, () => setHeld(false), { once: true });
      onTake(first, tileFor(metric, newId()), atOnce);
    };
    if (event.pointerType === "touch") rested(first, () => take(true), () => {});
    else take(false);
  };
  return (
    <Line place={place} id={metric.key} whole={metric.label.length > SHORT} isOn={isOn} isHeld={held} onHold={hold} onPress={() => { if (!went.current) onAdd(tileFor(metric, newId())); }}
      name={<><PixelIcon kind={metric.icon as Kind} head size={12.6} />&nbsp;&nbsp;<span><Read as={asOf(metric.icon as Kind)}>{metric.label}</Read></span></>}
      note={isSent ? sent : undefined}
      state={metric.label.length <= SHORT ? <span className={css.curve}>{number && number.values.length > 1 && <StepArea values={number.values} height={16} />}</span> : undefined}
      figure={number ? short(number.value, data!.means) : ""}
      under={isOn && <About of={metric} />} />
  );
}

/** What it counts, what cuts it, who answers for it, and its name in the code. */
function About({ of: { key, description, owner, fields } }: { of: Metric }) {
  const splits = fields.filter(({ use }) => use === "split").map(({ label }) => label);
  const sent = sentAs(key);
  const rows: [string, string][] = [...(splits.length ? [["Split", splits.join(", ")] as [string, string]] : []), ...(owner ? [["Owner", owner] as [string, string]] : []), ...(sent ? [["Sent as", sent] as [string, string]] : [])];
  return <>{description && <p>{description}</p>}{rows.length > 0 && <Pairs rows={rows} />}</>;
}

/** Its name says of what already: "19.5", never "19.5 tasks". Only a time, a share, money and a size need their sign. */
function short(value: number | null, means: Meaning): string {
  if (value !== null && means.kind === "money") return value >= 1000 ? tickerOf(means)(value) : writerOf(means)(value);
  if (value === null || means.kind === "duration") return writerOf(means)(value);
  const sign = means.unit && /^(%|[kKMGT]?i?B|ns|us|ms|s|min|h)$/.test(means.unit) ? means.unit : undefined;
  if (sign) return writerOf({ ...means, unit: sign })(value);
  if (means.unit === "By" || means.unit === "bytes") { const power = Math.min(4, Math.max(0, Math.floor(Math.log10(Math.max(1, value)) / 3))); return `${Number((value / 1000 ** power).toPrecision(3))} ${["B", "KB", "MB", "GB", "TB"][power]}`; }
  return Math.abs(value) >= 100_000 ? compact(value) : writerOf({ kind: "number" })(value);
}

/** Asked only once it comes into view: there may be hundreds. */
function useSeen(of: React.RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const watch = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) setSeen(true); }, { rootMargin: "80px" });
    watch.observe(of.current!);
    return () => watch.disconnect();
  }, [seen, of]);
  return seen;
}
