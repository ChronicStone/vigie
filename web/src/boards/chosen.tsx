import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { AskTile, Look, SqlTile, Tile } from "../../../server/boards/board.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import type { Change } from "../../../server/boards/steps.ts";
import { aboutAsked } from "../../../server/lib/asked.ts";
import { Button, Editor, Field, Pick, PixelIcon, Question, Row, Segmented } from "../kit/index.ts";
import { kindOf } from "./body.tsx";
import css from "./builder.module.css";
import type { Doing } from "./hands.tsx";
import { Second } from "../question/second.tsx";
import { askOf, type Choice, choiceOf, metricOf, unitOf } from "../question/ask.ts";
import { type Around, useQuestion } from "../question/use.ts";
import { asking, looksFor, namedAfter } from "./question.ts";

type Setting = { tile: Tile; metrics: readonly Metric[]; around: Around; /** The list is only the first of them. */ more: boolean; onMeet: (metric: Metric) => void; onDo: Doing };

/** What is selected: what the chart shows, how it is drawn, and what can be done to it. */
export function Chosen({ tiles, onCopy, onRemove, ...rest }: Omit<Setting, "tile"> & { tiles: readonly Tile[]; onCopy: () => void; onRemove: () => void }) {
  const [tile] = tiles;
  if (!tile) return null;
  const alone = tiles.length === 1;
  return (
    <section className={css.chosen} aria-label={alone ? tile.title : `${tiles.length} charts`}>
      <header>
        <PixelIcon kind={alone ? kindOf(tile) : "boards"} head />
        {alone ? <Name key={tile.id} tile={tile} onDo={rest.onDo} /> : <h2>{tiles.length} charts</h2>}
        <Button kind="act" onClick={onCopy}>Copy</Button>
        <Button kind="act" onClick={onRemove}>Remove</Button>
      </header>
      {alone && <Settings key={tile.id} tile={tile} {...rest} />}
    </section>
  );
}

function Name({ tile: { id, title }, onDo }: { tile: Tile; onDo: Doing }) {
  const leave = (event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); event.stopPropagation(); event.currentTarget.blur(); } };
  return <textarea aria-label="Name" rows={1} value={title} maxLength={200} onChange={(event) => onDo({ do: "set", id, to: { title: event.target.value.replace(/\s*\n\s*/g, " ") } }, { key: `title:${id}` })} onKeyDown={leave} />;
}

type Set = (to: Change, /** More of the same is one step. */ key?: string) => void;
function Settings({ tile, metrics, around, more, onMeet, onDo }: Setting) {
  const set: Set = (to, key) => onDo({ do: "set", id: tile.id, to }, key ? { key: `${key}:${tile.id}` } : {});
  const asked = "ask" in tile ? choiceOf(tile.ask, metrics) : null;
  // What is counted in each request is asked by an alert, not by a chart.
  const choice = asked?.per ? null : asked;
  const isLine = "ask" in tile && !["top", "table", "spread"].includes(tile.as);
  // A chart nobody named follows its question.
  const isNamed = tile.title !== "" && !(choice && tile.title === namedAfter(choice, tile.as));
  return (
    <div>
      {"ask" in tile && <Asking {...{ tile, choice, metrics, around, more, onMeet, set, isNamed }} />}
      {"sql" in tile && <Sql tile={tile} onSql={(sql) => set({ sql }, "sql")} onFormat={(format) => set({ format: format === "number" ? null : format })} />}
      <Row label="Drawn as"><Looks tile={tile} onLook={(as) => set({ as, ...(choice && !isNamed && { title: namedAfter(choice, as) }) })} /></Row>
      {isLine && <Limit key={`${tile.limit}`} value={tile.limit} unit={choice ? unitOf(choice) : undefined} onChange={(limit) => set({ limit: limit ?? null })} />}
    </div>
  );
}

// ── What it shows ────────────────────────────────────────────────────────────────────────────────────────────────────

function Asking({ tile, choice, metrics, around, more, onMeet, set, isNamed }: Omit<Setting, "tile" | "onDo"> & { tile: AskTile; choice: Choice | null; set: Set; isNamed: boolean }) {
  const change = (next: Choice) => {
    const asked = asking(tile, askOf(next, tile.ask));
    set({ ask: asked.ask, as: asked.as, ...(!isNamed && { title: namedAfter(next, asked.as) }), ...(asked.as !== tile.as && { limit: null }) });
  };
  // What is gone, or was asked in words the rail does not have, is still drawn. Another metric can take its place.
  const called = metricOf(tile.ask, metrics)?.label ?? aboutAsked(tile.ask).watches;
  const { show, how, only, by } = useQuestion({ choice, called, metrics, more, around, onChange: change, onMeet });
  if (!choice) return <Row label="Show"><Pick label="Show" hint="Find" empty="None" value={called} groups={show.groups} chosen={new Set([tile.ask.from])} onChoose={show.onChange} onTyped={show.onTyped} trigger={<Button caret>{called}</Button>} /></Row>;
  return (
    <Question
      layout="rows"
      show={show}
      how={how}
      only={only}
      by={by}
      against={["lines", "area", "number"].includes(tile.as) && !choice.by ? { value: tile.against, onChange: (against) => set({ against: against ?? null }) } : null}
    ><Second layout="rows" {...{ choice, metrics, more, around }} onChange={change} onMeet={onMeet} /></Question>
  );
}

// ── How it is drawn ──────────────────────────────────────────────────────────────────────────────────────────────────

const LOOKS: Record<Exclude<Look, "number">, { label: string; path: string; line?: true }> = {
  lines: { label: "Line", path: "M0 12H5V7H10V9H15V4H20V6H26", line: true },
  bars: { label: "Bars", path: "M1 14V8H4V14ZM7 14V4H10V14ZM13 14V7H16V14ZM19 14V2H22V14Z" },
  area: { label: "Area", path: "M0 14V9H6V6H13V8H19V3H26V14Z" },
  top: { label: "Top list", path: "M0 2H22V5H0ZM0 7H15V10H0ZM0 12H8V15H0Z" },
  table: { label: "Table", path: "M0 1H26V3H0ZM0 7H26V8H0ZM0 13H26V14H0Z" },
  spread: { label: "Spread", path: "M0 11H4V15H0ZM5 6H9V10H5ZM5 11H9V15H5ZM10 1H14V5H10ZM10 6H14V10H10ZM15 6H19V10H15ZM15 11H19V15H15ZM20 11H24V15H20Z" },
};
function Looks({ tile, onLook }: { tile: Tile; onLook: (as: Look) => void }) {
  const said = looksFor(tile);
  const now = tile.as === "number" ? "lines" : tile.as;
  // Five of them, always in the same place. The sixth is only there for a time that is not split.
  const all = (["lines", "bars", "area", "top", "table"] as const satisfies Look[] as Exclude<Look, "number">[]).concat(said.includes("spread") ? ["spread"] : []);
  return <Segmented label="Drawn as" options={all.map((as) => ({ value: as, label: LOOKS[as].label, mark: LOOKS[as], isOff: !said.includes(as) }))} value={now} onChange={onLook} />;
}

/** Typed as a number, kept once it is one. */
function Limit({ value, unit, onChange }: { value: number | undefined; unit: string | undefined; onChange: (limit: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const number = Number(text.replace(",", "."));
  const isWrong = text.trim() !== "" && !(Number.isFinite(number) && number > 0);
  const next = text.trim() ? number : undefined;
  const keep = () => { if (!isWrong && next !== value) onChange(next); };
  return <Row label="Limit" isWrong={isWrong}><Field label="Limit" hideLabel inputMode="decimal" placeholder="None" unit={unit} value={text} error={isWrong ? "Not a number" : undefined} onValueChange={(typed: string) => setText(typed)} onBlur={keep} onKeyDown={(key) => key.key === "Enter" && keep()} /></Row>;
}

const FORMATS = [{ value: "number", label: "Number" }, { value: "ms", label: "Time" }, { value: "percent", label: "%" }] as const;
function Sql({ tile, onSql, onFormat }: { tile: SqlTile; onSql: (sql: string) => void; onFormat: (format: (typeof FORMATS)[number]["value"]) => void }) {
  const [text, setText] = useState(tile.sql);
  const send = useRef(onSql);
  useEffect(() => { send.current = onSql; });
  // What is typed is asked once the typing stops.
  useEffect(() => {
    if (text === tile.sql) return;
    const later = setTimeout(() => send.current(text), 600);
    return () => clearTimeout(later);
  }, [text, tile.sql]);
  return (
    <>
      <div className={css.sql} data-keys-stay-here=""><Editor value={text} onChange={setText} /></div>
      <Row label="Values"><Segmented label="Values" options={FORMATS} value={tile.format ?? "number"} onChange={onFormat} /></Row>
    </>
  );
}
