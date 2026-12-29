import { Suspense, useMemo, useRef, useState } from "react";
import { runSqlFn } from "@web/fns/explore-page.ts";
import { useScoped } from "@web/lib/api.ts";
import { exported } from "@web/lib/csv.ts";
import { useGo } from "@web/lib/go.tsx";
import { length, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Answer, Block, Button, Editor, Empty, Hole, saidOf, Segmented, Split, statusOf, toast, usePlan } from "../kit/index.ts";
import { drawnOf, limitFor, PER } from "../question/figures.ts";
import { AnswerRows } from "../shell/answer-rows.tsx";
import { ALL, SHOWN, useAsked } from "./asked.ts";
import { Lines, LinesWait, LineTable, useRead } from "./lines.tsx";
import { type Address, elsewhere, Way } from "./page.tsx";
import { Questions, Tables } from "./rail.tsx";
import { alertSql, linesOf, panelSql, readingOf } from "./result.ts";
import { InExplore, type Keeps, ToBoard, ToBoardButton } from "./save.tsx";

/** What it opens on when a question has no short SQL of its own. */
const START = `select\n  toStartOfInterval(Timestamp, interval 1 minute) as at,\n  count() as requests\nfrom requests\nwhere $__timeFilter(Timestamp) and Environment = $__env\ngroup by at\norder by at`;
const TALL = 230;
const NO_FIELD: readonly string[] = [];

/** The same page, asked by hand. It opens on the SQL of the question, so there is always something to change. */
export function SqlPage({ at, step, set }: Address) {
  const go = useGo();
  const scope = useScope();
  const { data: built, answer } = useAsked(at, { refetchInterval: false });
  const own = built ? (built.sql ?? START) : answer.error && statusOf(answer.error) < 500 ? START : undefined;
  const asked = at.sql ?? own;
  const [draft, setDraft] = useState<string | null>(null);
  const [from, setFrom] = useState(asked);
  // Another question came with the address: what was being written is over.
  if (from !== asked) { setFrom(asked); if (at.sql !== undefined || from !== undefined) setDraft(null); }
  const text = draft ?? asked ?? "";
  const field = useRef<HTMLTextAreaElement>(null);
  const told = useScoped(runSqlFn, { sql: asked ?? "" }, { enabled: Boolean(asked?.trim()), retry: false });
  const [keeps, setKeeps] = useState<Keeps | null>(null);
  const [isRows, setIsRows] = useState(false);
  const [table, setTable] = useState<string>();

  /** It is still what the builder asks: what is known of it stays known. */
  const same = built && asked === built.sql ? built : null;
  /** What was written cannot be read, and the server says why. */
  const refused = told.error && statusOf(told.error) < 500 ? saidOf(told.error) : undefined;
  const asking = asked === undefined ? { ...answer, data: undefined } : told;
  const result = refused ? undefined : told.data;
  const reading = useMemo(() => (result ? readingOf(result) : null), [result]);
  const title = same ? same.title : "Result";
  const over = useMemo(() => (result && reading ? linesOf(result, reading, { to: scope.to, per: same?.per ? PER[same.per] : undefined, title: same?.title ?? reading.numbers[0]! }) : null), [result, reading, scope.to, same]);
  const [top, setTop] = useState(SHOWN);
  const off = useMemo(() => new Set(at.off), [at.off]);
  const drawn = useMemo(() => drawnOf(over?.lines.slice(0, top) ?? [], off), [over, top, off]);
  const one = useRead(drawn);
  const of = { title, means: same?.means ?? {}, start: over?.start ?? 0, step: over?.step ?? 60_000, past: null };
  const plan = usePlan("explore sql", result ? { lines: over !== null, more: over !== null && over.lines.length > SHOWN } : undefined, { lines: true, more: true });
  const isChart = plan.lines && !isRows;
  const shown = drawn.filter((one) => !one.off).map(({ line }) => line);

  const run = () => {
    setTop(SHOWN);
    if (!text.trim()) return field.current?.focus();
    if (text === asked) return void told.refetch();
    step({ sql: text === own ? undefined : text, off: undefined });
  };
  const write = (word: string) => {
    const place = field.current;
    const [start, end] = place ? [place.selectionStart, place.selectionEnd] : [text.length, text.length];
    const before = text.slice(0, start);
    const put = `${before && !/[\s(,.]$/.test(before) ? " " : ""}${word}`;
    setDraft(`${before}${put}${text.slice(end)}`);
    requestAnimationFrame(() => { place?.focus(); place?.setSelectionRange(start + put.length, start + put.length); });
  };
  const toggle = (id: string) => {
    const next = new Set(off);
    if (!next.delete(id)) next.add(id);
    set({ off: next.size && drawn.some(({ line }) => !next.has(line.id)) ? [...next] : undefined });
  };
  const alert = () => {
    if (same) return go("/alerts/new", { ask: same.ask });
    const sql = result && asked && alertSql(asked, reading, result.columns);
    if (!sql) return toast("An alert watches a number: this answer has none");
    go("/alerts/new", { rule: { when: { source: "sql", sql }, ...(reading && { above: limitFor(shown) }), /** Long enough to hold a whole moment of the answer. */ window: `${Math.max(5, Math.ceil((2 * of.step) / 60_000))}m` }, name: "A number from Explore" });
  };
  const kept = JSON.stringify(same ? { ask: built!.asked, vs: at.vs } : { sql: asked });
  const names = { name: same ? same.name : "", at: kept, onClose: () => setKeeps(null) };
  return (
    <>
      <Way on="SQL" />
      <Split label="Other questions" rail={<><Tables sql={asked} table={table} onTable={setTable} onWrite={write} /><Questions onAsk={(next) => { setDraft(null); setTop(SHOWN); step(next); }} /></>}>
        <Block kind="database" title="SQL" actions={
          <>
            <Button onClick={() => go("/explore", elsewhere(at))}>Builder</Button>
            <Button onClick={() => setKeeps("explore")}>Save in Explore</Button>
            <Button kind="primary" working={told.isFetching && !scope.live} shortcut="mod+Enter" onClick={run}>Run</Button>
          </>
        }>
          <Editor field={field} value={text} waiting={asked === undefined} onChange={setDraft} onRun={run} />
        </Block>
        <Block fills={refused ? undefined : "window"} kind={same?.about ?? "chart"} title={asked === undefined ? <Hole w={148} /> : title} meta={same?.split ? `by ${same.split.label.toLowerCase()}` : result && `${times(result.rows.length, "row")}, ${length(result.elapsed)}`} actions={!refused && (
          <>
            {plan.lines && <Segmented label="Shown as" options={[{ value: "chart", label: "Chart" }, { value: "rows", label: "Rows" }]} value={isRows ? "rows" : "chart"} onChange={(next) => setIsRows(next === "rows")} />}
            <Button onClick={() => result && exported(result)}>Export</Button>
            <Button onClick={alert}>Alert me</Button>
            <ToBoardButton from={1400} onPress={() => setKeeps("board")} />
          </>
        )} ruled footer={isChart && !refused && plan.more && top === SHOWN && (result ? <Button onClick={() => setTop(ALL)}>Show more</Button> : <Hole w={92} as="control" />)}>
          {refused ? <Empty>{refused}</Empty> : <Answer of={asking} waiting={isChart ? <LinesWait period={[scope.from, scope.to]} now={!scope.custom} height={TALL} /> : <AnswerRows of={undefined} />}>
            {(result) => result.rows.length === 0 ? <Empty>No row in this period</Empty>
              : isChart ? <Lines of={of} drawn={drawn} read={one} period={[scope.from, scope.to]} now={!scope.custom} height={TALL} />
              : <AnswerRows of={result} />}
          </Answer>}
          {isChart && !refused && result?.rows.length !== 0 && <LineTable scrolls asked={asking} of={of} drawn={over ? drawn : undefined} row={one.row} head={same?.split?.label ?? reading?.split ?? "Metric"} fields={same?.asked.by ?? NO_FIELD} onToggle={toggle} empty={null} />}
        </Block>
      </Split>
      <Suspense>
        {keeps === "board" && result && asked && <ToBoard {...names} question={same ? { ask: same.ask } : { env: scope.env, ...(isChart && reading ? { sql: panelSql(asked, reading, shown), drawn: "lines" } : { sql: asked, drawn: "table" }) }} />}
        {keeps === "explore" && asked && <InExplore {...names} />}
      </Suspense>
    </>
  );
}
