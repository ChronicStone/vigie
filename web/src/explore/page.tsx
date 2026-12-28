import { useMemo, useState } from "react";
import { markersFn } from "@web/fns/sending.ts";
import { useFn } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { useScope } from "@web/lib/scope.ts";
import { aboutAsked } from "../../../server/lib/asked.ts";
import { AGAINST, Answer, Asks, Block, Button, Cell, Empty, Hole, Pick, Question, Split, Tabs, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { askOf, type Choice, onlyOf, readOf, wholeNameOf } from "../question/ask.ts";
import { drawnOf, EACH, NOTHING as WHY } from "../question/figures.ts";
import { Second } from "../question/second.tsx";
import { useQuestion } from "../question/use.ts";
import { BarTabs, BarTools } from "../shell/bar.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { useAsked } from "./asked.ts";
import { Lines, LinesWait, LineTable } from "./lines.tsx";
import { CodeBlock, Questions } from "./rail.tsx";
import { AsMetric, InExplore, KeepMenu, type Keeps, ToBoard, ToBoardButton } from "./save.tsx";
import { type Asking, type ExploreSearch, NOTHING } from "./search.ts";

/** What its address says, and how it changes: `step` is what the reader did, `set` stays on the same step. */
export type Address = { at: ExploreSearch; step: (patch: Asking & { svc?: undefined }) => void; set: (patch: Asking) => void };

export function Modes({ on, at }: { on: "builder" | "sql"; at: ExploreSearch }) {
  const go = useGo();
  return <BarTabs><Tabs label="How it is asked" tabs={[{ value: "builder", label: "Builder" }, { value: "sql", label: "SQL" }]} value={on} onChange={(next) => go(next === "sql" ? "/explore/sql" : "/explore", { ...at, off: undefined, save: undefined })} /></BarTabs>;
}

const TALL = [320, 230] as const;
/** With those that go on under themselves, where so many letters go in one. */
const linesIn = (code: string, letters: number) => code.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / letters)), 0);
const NO_FIELD: readonly string[] = [];

export function Builder({ at, step, set }: Address) {
  const scope = useScope();
  const go = useGo();
  const isNarrow = useNarrow();
  const height = TALL[isNarrow ? 1 : 0];
  const { around, metrics, more, meet, ask, choice, gone, isKnown, answer, data } = useAsked(at);
  const markers = useFn(markersFn, { env: scope.env, from: scope.from, to: scope.to }, { refetchInterval: false });
  const events = useMemo(() => markers.data?.map(({ at: when, title }) => ({ at: when, label: title })), [markers.data]);
  const [keeps, setKeeps] = useState<Keeps | null>(null);
  const change = (next: Choice) => step({ ...NOTHING, vs: at.vs, ask: askOf(next) });
  const read = choice || !metrics ? undefined : ask ? readOf(ask, metrics) : gone !== undefined ? { called: gone } : undefined;
  const question = useQuestion({ choice, called: read?.called ?? (ask ? aboutAsked(ask).watches : ""), metrics, more, around, whole: true, onMeet: meet, onChange: change });

  const off = useMemo(() => new Set(at.off), [at.off]);
  const drawn = useMemo(() => data && drawnOf(data.lines, off), [data, off]);
  const isDrawn = data !== undefined && data.problem === null;
  const isSilent = isDrawn && data.lines.length === 0;
  const plan = usePlan("explore", isDrawn ? { sql: data.sql ? linesIn(data.sql, isNarrow ? 40 : 47) : 0 } : undefined, { sql: 10 });
  if (metrics?.length === 0) return <><Modes on="builder" at={at} /><Nothing part="event" kind="chart" waiting={null} /></>;

  const against = at.vs && AGAINST[at.vs];
  const vs = { value: at.vs, onChange: (next: typeof at.vs) => step({ vs: next }) };
  const isNarrowed = Boolean(data?.asked.where?.length || scope.services);
  const kept = JSON.stringify({ ask, vs: at.vs, top: at.top });
  const keeping = keeps ?? (at.save ? "board" : null);
  const close = () => { setKeeps(null); if (at.save) set({ save: undefined }); };
  const names = data ? { name: data.name, onClose: close } : null;
  return (
    <>
      <Modes on="builder" at={at} />
      <BarTools>
        <Button onClick={() => data && go("/alerts/new", { ask: data.ask })}>Alert me</Button>
        <ToBoardButton onPress={() => setKeeps("board")} />
        <KeepMenu isMetric onKeep={setKeeps} />
      </BarTools>
      <Split label="Other questions" rail={<><Questions hasMetrics onAsk={step} />{plan.sql > 0 && !(answer.error && !data) && <CodeBlock sql={isDrawn ? (data.sql ?? undefined) : undefined} lines={plan.sql} />}</>}>
        {!isKnown ? <AsksWait />
          : read ? <Asks><Pick label="Show" hint="Find" empty="None" value={question.show.label} groups={question.show.groups} chosen={new Set()} onChoose={question.show.onChange} onTyped={question.show.onTyped} /><Cell isFixed mono={read.only !== undefined} label="Only" value={read.only ?? "All"} /><Cell isFixed label="Split by" value={read.by ?? "None"} /><Cell isFixed label="Against" value={against ?? "None"} /></Asks>
          : <Question layout="line" {...question} against={vs}>{choice && <Second layout="line" {...{ choice, metrics, more, around }} onChange={change} onMeet={meet} />}</Question>}
        <Block kind={data?.about ?? "chart"} title={data?.title ?? gone ?? <Hole w={148} />} meta={data && ([data.split && `by ${data.split.label.toLowerCase()}`, data.per && EACH[data.per]].filter(Boolean).join(", ") || undefined)}>
          <Answer of={answer} waiting={<LinesWait period={[scope.from, scope.to]} height={height} />}>
            {(said) => said.problem ? <Empty>{said.problem.says}</Empty>
              : said.lines.length === 0 ? <Empty action={isNarrowed && <Button onClick={() => ask && step({ ...NOTHING, vs: at.vs, ask: { ...ask, where: undefined }, svc: undefined })}>Show everything</Button>}>{WHY[said.nothing ?? "silent"]}</Empty>
              : <Lines of={said} drawn={drawn!} period={[scope.from, scope.to]} live={scope.live} events={events} against={against} height={height} />}
          </Answer>
        </Block>
        {!isSilent && !(answer.error && !data) && <Block list title={data?.split?.label ?? "Metric"} ruled footer={data?.more && at.top === undefined && <Button onClick={() => set({ top: 50 })}>Show more</Button>}><LineTable of={data} drawn={drawn} head={data?.split?.label ?? "Metric"} fields={data?.asked.by ?? NO_FIELD} change={against && data?.split && data.past === null ? `Against ${against.toLowerCase()}` : undefined} onToggle={(id) => toggle(id)} onOnly={choice?.by ? (value) => change(onlyOf({ ...choice, by: null }, [...choice.only.filter(({ field }) => field.id !== choice.by!.id), { field: choice.by!, value }])) : undefined} empty={null} /></Block>}
      </Split>
      {names && keeping === "board" && <ToBoard {...names} at={kept} question={{ ask: data!.ask }} />}
      {names && keeping === "metric" && <AsMetric name={choice ? wholeNameOf({ ...choice, by: null }) : data!.title} onClose={close} ask={{ ...data!.ask, by: undefined }} />}
      {names && keeping === "explore" && <InExplore {...names} at={kept} />}
    </>
  );

  function toggle(id: string) {
    const next = new Set(off);
    if (!next.delete(id)) next.add(id);
    // The last one taken off brings them all back.
    set({ off: next.size && drawn?.some(({ line }) => !next.has(line.id)) ? [...next] : undefined });
  }
}

const HOLES = { Show: 148, Only: 32, "Split by": 56, Against: 40, With: 40 };
const AsksWait = () => <Asks>{Object.entries(HOLES).map(([label, w]) => <Cell key={label} isFixed label={label} value={<span data-wait=""><Hole w={w} /></span>} />)}</Asks>;
