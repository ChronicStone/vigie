import { Suspense, useMemo, useState, type ReactNode } from "react";
import { markersFn } from "@web/fns/sending.ts";
import { useFn } from "@web/lib/api.ts";
import { useGo, useZoom } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { aboutAsked } from "../../../server/lib/asked.ts";
import { AGAINST, Answer, Asks, Block, Button, Cell, Crumbs, Empty, Hole, Parts, Past, Pick, Question, Segmented, Sheet, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { askOf, type Choice, onlyOf, readOf, wholeNameOf } from "../question/ask.ts";
import { drawnOf, EACH, NOTHING as WHY } from "../question/figures.ts";
import { Second } from "../question/second.tsx";
import { useQuestion } from "../question/use.ts";
import { BarName } from "../shell/bar.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { ALL, noneOf, useAsked } from "./asked.ts";
import { Lines, LinesWait, LineTable, type Look, useRead } from "./lines.tsx";
import { Questions } from "./rail.tsx";
import { AsMetric, InExplore, KeepMenu, type Keeps, ToBoard, ToBoardButton } from "./save.tsx";
import { type Asking, type ExploreSearch, NOTHING } from "./search.ts";

/** What its address says, and how it changes: `step` is what the reader did, `set` stays on the same step. */
export type Address = { at: ExploreSearch; step: (patch: Asking & { svc?: undefined }) => void; set: (patch: Asking) => void };

/** The same question, asked the other way. */
export const elsewhere = (at: ExploreSearch) => ({ ...at, off: undefined, save: undefined });
/** Which way this is, after the place. A phone has room for one word, and the builder is what Explore is. */
export function Way({ on }: { on: "Builder" | "SQL" }) {
  const isAlone = useNarrow() && on === "Builder";
  return <BarName name={on}><Crumbs>{isAlone ? "Explore" : on}</Crumbs></BarName>;
}

/** The least of it: it takes what the rows leave of the window. */
const TALL = [280, 230] as const;
const NO_FIELD: readonly string[] = [];
const LOOKS = [{ value: "steps", label: "Stepped", icon: "stepped" }, { value: "bars", label: "Bars", icon: "bars" }, { value: "table", label: "Table", icon: "table" }] as const;

export function Builder({ at, step, set }: Address) {
  const scope = useScope();
  const go = useGo();
  const height = TALL[useNarrow() ? 1 : 0];
  const isSlim = useSlim();
  const { around, metrics, more, meet, ask, choice, gone, isKnown, answer, data, before, isLooking } = useAsked(at);
  const zoom = useZoom();
  /** What is drawn: the answer, or where it has nothing the day or the week before. */
  const seen = before ?? data;
  const markers = useFn(markersFn, { env: scope.env, from: scope.from, to: scope.to }, { refetchInterval: false });
  const events = useMemo(() => markers.data?.map(({ at: when, title }) => ({ at: when, label: title })), [markers.data]);
  const [keeps, setKeeps] = useState<Keeps | null>(null);
  const change = (next: Choice) => step({ ...NOTHING, vs: at.vs, ask: askOf(next) });
  const read = choice || !metrics ? undefined : ask ? readOf(ask, metrics) : gone !== undefined ? { called: gone } : undefined;
  const question = useQuestion({ choice, called: read?.called ?? (ask ? aboutAsked(ask).watches : ""), metrics, more, around, whole: true, onMeet: meet, onChange: change });

  const off = useMemo(() => new Set(at.off), [at.off]);
  const drawn = useMemo(() => seen && drawnOf(seen.lines, off), [seen, off]);
  const one = useRead(drawn);
  const hasMore = usePlan("more lines", data && Boolean(data.more), true);
  if (metrics?.length === 0) return <><Way on="Builder" /><Nothing part="event" kind="chart" waiting={null} /></>;

  const against = at.vs && AGAINST[at.vs];
  const vs = { value: at.vs, onChange: (next: typeof at.vs) => step({ vs: next }) };
  const isNarrowed = Boolean(data?.asked.where?.length || scope.services);
  const look = at.as ?? "steps";
  const looks = <Segmented label="Drawn as" options={LOOKS} value={look} onChange={(next) => set({ as: next === "steps" ? undefined : next })} />;
  const kept = JSON.stringify({ ask, vs: at.vs, top: at.top, as: at.as });
  const keeping = keeps ?? (at.save ? "board" : null);
  const close = () => { setKeeps(null); if (at.save) set({ save: undefined }); };
  const everything = isNarrowed && <Button onClick={() => ask && step({ ...NOTHING, vs: at.vs, ask: { ...ask, where: undefined }, svc: undefined })}>Show everything</Button>;
  const names = data ? { name: data.name, onClose: close } : null;
  const isTable = look === "table" && !data?.problem;
  const head = data?.split?.label ?? "Metric";
  const isNone = data?.lines.length === 0 && !data.problem;
  /** Which nothing it is, when the last one was, and the way there. */
  const none = isNone && !isLooking ? {
    says: data.nothing === "silent" || data.nothing === "nothing matched" ? noneOf(data.asked.from) : WHY[data.nothing ?? "silent"],
    last: before && `Last one ${say.at(before.last.at, "full")}`,
    way: <>{everything}{before && <Button onClick={() => zoom([before.last.from, before.last.to])}>{`Go to ${say.at(before.last.at, "full")}`}</Button>}</>,
  } : null;
  const lines = <LineTable scrolls={isTable} alone={isTable} asked={answer} of={seen} drawn={drawn} row={one.row} head={head} fields={data?.asked.by ?? NO_FIELD} change={against && data?.split ? `vs ${against.toLowerCase()}` : undefined} onToggle={(id) => toggle(id)} onOnly={choice?.by ? (value) => change(onlyOf({ ...choice, by: null }, [...choice.only.filter(({ field }) => field.id !== choice.by!.id), { field: choice.by!, value }])) : undefined} empty={null} />;
  return (
    <>
      <Way on="Builder" />
      <Sheet fills="window"><Parts>
        {!isKnown ? <AsksWait end={looks} />
          : read ? <Asks end={looks}><Pick label="Show" hint="Find" empty="None" value={question.show.label} groups={question.show.groups} chosen={new Set()} onChoose={question.show.onChange} onTyped={question.show.onTyped} /><Cell isFixed mono={read.only !== undefined} label="Only" value={read.only ?? "All"} /><Cell isFixed label="Split by" value={read.by ?? "None"} /><Cell isFixed label="Against" value={against ?? "None"} /></Asks>
          : <Question layout="line" {...question} against={vs} end={looks}>{choice && <Second layout="line" {...{ choice, metrics, more, around }} onChange={change} onMeet={meet} />}</Question>}
        <Block list={isTable} fills={!isTable} kind={data?.about ?? "chart"} title={data?.title ?? gone ?? <Hole w={148} />} meta={data && ([data.split && `by ${data.split.label.toLowerCase()}`, seen!.per && EACH[seen!.per], before && `${scope.custom ? "" : "last "}${say.length(before.long)}`].filter(Boolean).join(", ") || undefined)} actions={
          <>
            {against && data?.past && !isSlim && <Past>{data.split ? `All of them, ${against.toLowerCase()}` : against}</Past>}
            <Button onClick={() => go("/explore/sql", elsewhere(at))}>View SQL</Button>
            <Button onClick={() => data && go("/alerts/new", { ask: data.ask })}>Alert me</Button>
            <ToBoardButton kind="primary" onPress={() => setKeeps("board")} />
            <KeepMenu onKeep={setKeeps} />
          </>
        }>
          {/* A table holds all there is of each: it takes the place of the chart, and has its own rows while it waits. */}
          {isTable ? <>{none && <Empty note={none.last} action={none.way}>{none.says}</Empty>}{(!none || before) && lines}</> : <Answer of={isLooking ? { ...answer, data: undefined } : answer} waiting={<LinesWait period={[scope.from, scope.to]} now={!scope.custom} height={height} />}>
            {(said) => said.problem ? <Empty>{said.problem.says}</Empty>
              : <Lines of={before ?? said} look={look as Look} drawn={drawn!} read={one} period={before?.period ?? [scope.from, scope.to]} framed={before && [scope.from, scope.to]} now={(before?.period[1] ?? scope.to) === scope.to && !scope.custom} events={before ? undefined : events} against={against} height={height} />}
          </Answer>}
        </Block>
        {!isTable && !data?.problem && <Block list title={none?.says ?? head} meta={none?.last} actions={none?.way} ruled={!none} footer={!none && hasMore && at.top === undefined && (data ? <Button onClick={() => set({ top: ALL })}>Show more</Button> : <Hole w={92} as="control" />)}>{(!none || before) && lines}</Block>}
      </Parts></Sheet>
      <Questions isWide onAsk={step} />
      <Suspense>
        {names && keeping === "board" && <ToBoard {...names} at={kept} question={{ ask: data!.ask }} />}
        {names && keeping === "metric" && <AsMetric name={choice ? wholeNameOf({ ...choice, by: null }) : data!.title} onClose={close} ask={{ ...data!.ask, by: undefined }} />}
        {names && keeping === "explore" && <InExplore {...names} at={kept} />}
      </Suspense>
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
const AsksWait = ({ end }: { end: ReactNode }) => <Asks end={end}>{Object.entries(HOLES).map(([label, w]) => <Cell key={label} isFixed label={label} value={<span data-wait=""><Hole w={w} /></span>} />)}</Asks>;
