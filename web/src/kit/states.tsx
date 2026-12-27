import { use, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { nameIn } from "./ident.tsx";
import { ARRIVE, Coming, Hole, lastTime, onPage } from "./arrive.tsx";
import { LOST, phaseOf, SLOW } from "./answer.ts";
import { Button } from "./button.tsx";
import { moment } from "./chart/format.ts";
import { type Kind, PixelBoard } from "./pixel.tsx";
import { Place } from "./place.ts";
import css from "./states.module.css";

/** What a block waits for: the shape a query of the app has. */
export interface Asked<T> {
  data: T | undefined;
  error: unknown;
  isFetching: boolean;
  dataUpdatedAt: number;
  refetch: () => unknown;
}

/** The old wait, one grey shape for everything. A piece draws its own now: give `waiting`. It goes once no page asks for it, and test/unit/kit-only.test.ts counts them. */
export type Shape = "chart" | "rows" | "figures" | "measure" | "pairs";

/**
 * Draws the answer of a question, or says why there is none: waiting, slow after 2 s, unreachable after 10 s with a new try, refused.
 * `waiting`: the same pieces without their answer, `<Chart waiting title="p95" />`, `<Pairs waiting={["Runs on"]} />`. Each stands at its own size, so nothing moves when it comes, and each arrives once.
 * Data once shown stays shown: when the newest does not come, a line says since when.
 */
export function Answer<T>({ of, waiting, shape = "rows", height, children }: { of: Asked<T>; waiting?: ReactNode; shape?: Shape; /** Of the chart to come. */ height?: number; children: (data: T) => ReactNode }) {
  const place = use(Place);
  // An answer that was here before has nothing to play.
  const has = of.data !== undefined;
  const coming = useRef(!has);
  useEffect(() => {
    if (!has) { coming.current = true; return; }
    const timer = setTimeout(() => { coming.current = false; }, ARRIVE);
    return () => clearTimeout(timer);
  }, [has]);
  const waited = useWaited(of.isFetching);
  // A new try, or the next minute of a period that moves, does not take the trouble off the screen: only an answer does.
  const [last, setLast] = useState<unknown>(null);
  const error = of.data === undefined ? (of.error ?? last) : of.error;
  if (error !== last) setLast(error);
  const refused = error !== null && statusOf(error) < 500;
  const phase = phaseOf({ has: of.data !== undefined, refused, down: error !== null && !refused, waited });
  const retry = () => void of.refetch();
  // The page and its wait are one tree: what somebody typed or opened while it waited is still there when the answer comes.
  if (waiting !== undefined && (has || (phase !== "failed"))) {
    const isLost = phase === "unreachable";
    const isWaiting = !has && !isLost;
    return (
      <div className={css.awaited} role={isWaiting ? "status" : undefined} aria-label={isWaiting ? (phase === "slow" ? "Still loading" : "Loading") : undefined} data-still={isLost ? "" : undefined} data-place={has ? undefined : place}>
        {phase === "stale" && <Stale since={of.dataUpdatedAt} onRetry={retry} />}
        <div className={css.awaited} inert={isLost}><Coming value={coming}>{has ? children(of.data as T) : waiting}</Coming></div>
        {phase === "slow" && <span className={css.slow} data-comes="">Still loading</span>}
        {isLost && (place === "block" ? <div className={css.lost} role="alert"><b>{saidOf(error) ?? "Vigie does not answer"}</b><Button icon="retry" working={of.isFetching && waited < LOST} onClick={retry}>Try again</Button></div> : <Place value="drawn"><Failed title={saidOf(error) ?? "Vigie does not answer"} onRetry={retry} working={of.isFetching && waited < LOST} /></Place>)}
      </div>
    );
  }
  if (phase === "loading" || phase === "slow") return <Loading shape={shape} height={height} slow={phase === "slow"} />;
  if (phase === "unreachable") return <Failed title={saidOf(error) ?? "Vigie does not answer"} shape={shape} onRetry={retry} working={of.isFetching && waited < LOST} />;
  // Asking again changes neither: it is not there, or not for this person.
  if (phase === "failed" && [403, 404].includes(statusOf(error))) {
    const [said, why] = halvesOf(saidOf(error) ?? "Not found");
    return <Empty kind={statusOf(error) === 403 ? "lock" : "find"} shape={shape} note={why}>{said}</Empty>;
  }
  if (phase === "failed") return <Failed title={saidOf(error) ?? "This did not load"} shape={shape} onRetry={retry} working={of.isFetching} />;
  return <>{phase === "stale" && <Stale since={of.dataUpdatedAt} onRetry={retry} />}<Coming value={coming}>{children(of.data as T)}</Coming></>;
}

/** The place of a `<Table fit>` whose code has not come yet, as tall as it was the last time. */
export const Room = ({ label, most }: { /** The one of the table. */ label: string; most: number }) => <div className={css.room} style={{ "--rows": Math.max(1, Math.min(most, lastTime(onPage(`rows ${label}`)) ?? most)) } as CSSProperties} aria-busy="true" />;

const statusOf = (error: unknown) => Number((error instanceof Error ? error.message : "").match(/^(\d{3})\|/)?.[1] ?? 500);
/** What the server wrote for a person comes with its status in front. Anything else is a machine talking to another. One sentence alone has no full stop, two have. */
const saidOf = (error: unknown) => (error instanceof Error ? /^\d{3}\|(.+)/s.exec(error.message)?.[1]!.replace(/^([^.]+)\.$/s, "$1") : undefined);

/** The first sentence is the title, which is one line. What follows is read under it. */
const halvesOf = (words: string) => { const at = words.indexOf(". "); return at < 0 ? [words] as const : [words.slice(0, at), words.slice(at + 2).replace(/^([^.]+)\.$/s, "$1")] as const; };

function useWaited(asking: boolean) {
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (!asking) return;
    const timers = [SLOW, LOST].map((after) => setTimeout(() => setWaited(after), after));
    return () => {
      timers.forEach(clearTimeout);
      setWaited(0);
    };
  }, [asking]);
  return waited;
}

const LINES = { chart: 5, rows: 7, figures: 5, measure: 2, pairs: 5 } as const;

export function Loading({ shape, height, slow = false }: { shape: Shape; height?: number; slow?: boolean }) {
  return (
    <div className={css.loading} role="status" aria-label={slow ? "Still loading" : "Loading"}>
      <Ghost shape={shape} height={height} />
      {slow && <span className={css.slow}>Still loading</span>}
    </div>
  );
}

/** What moves is on its way. Still, nothing is. */
function Ghost({ shape, height = 200, lines = LINES[shape], still }: { shape: Shape; height?: number; lines?: number; still?: boolean }) {
  const bare = shape === "chart" || shape === "measure";
  return (
    <div className={css.ghost} data-shape={shape} data-still={still} style={shape === "chart" ? { height } : undefined} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (bare ? <i key={i} /> : <span key={i}><i style={shape === "rows" ? { width: `${46 - ((i * 17) % 23)}%` } : undefined} /><i style={shape === "pairs" ? { width: `${50 - ((i * 13) % 27)}%` } : { width: 44 }} /></span>))}
    </div>
  );
}

type Said = { kind?: Kind; /** One line more, only when it helps. */ note?: ReactNode; /** The way to have some: one button, or the line of code with its Copy. */ action?: ReactNode; /** The page to come. */ shape?: Shape; /** The page to come, in its own pieces, each with `waiting`: it stands still behind what is said. */ behind?: ReactNode; /** There are some: what the reader typed or chose hides them. The page stays lit, and nothing is drawn. */ quiet?: boolean };

/**
 * Nothing to show, and that is fine. The words say what is absent: "No run failed". The action is the way to have some, if there is one.
 * In a block it is a line. Where the whole page is empty the page darkens and one thing is lit, in its middle: what there is none of, drawn, its sentence, and the way to have some. Behind it, the shape the page will have. A <Table> that fills its page draws that shape itself.
 */
export function Empty({ children, ...said }: Said & { children: string }) {
  return <Said title={children} {...said} />;
}
/** A block that had nothing to show the last time, while it asks again. */
export const EmptyToCome = () => <div className={css.note} aria-hidden="true"><p><Hole w={132} /></p></div>;

/** There are some, and none is what the reader looks for. One sentence for every list, and one way back. */
export function Unmatched({ text, shape, onClear }: { /** What was typed. Left out for filters. */ text?: string; shape?: Shape; onClear: () => void }) {
  return <Empty quiet shape={shape} action={<Button onClick={onClear}>Show all</Button>}>{text ? `Nothing matches "${text}"` : "Nothing matches"}</Empty>;
}

/** Which nothing it is. Each has its words and its one way out, the same on every list. */
export type Why =
  /** There are some, and none is what was typed or chosen. */
  | { is: "narrowed"; text?: string; onClear: () => void }
  /** None from the services that are chosen. */
  | { is: "services"; names: readonly string[]; onClear: () => void }
  /** None in this period: when the last one was, as it is said, and the way there. */
  | { is: "period"; last?: string; onGo?: () => void }
  /** Things came, and none is one of these: that is good news. */
  | { is: "calm"; says: string; note?: string }
  /** It never had one. `how`: the button, or the line of code that sends it. */
  | { is: "never"; how?: ReactNode }
  /** Not for this person: who can give it. */
  | { is: "closed"; ask?: string };

/** Nothing in a list, and why. `one`: what there is none of, "customer". Left out, there is nothing at all. */
export function None({ one, why, kind, shape }: { one?: string; why: Why; kind?: Kind; shape?: Shape }) {
  const none = one ? `No ${one}` : "Nothing";
  const said = { kind, shape };
  switch (why.is) {
    case "narrowed": return <Unmatched text={why.text} shape={shape} onClear={why.onClear} />;
    case "services": return <Empty {...said} action={<Button onClick={why.onClear}>All services</Button>}>{`${none} from ${why.names.length === 1 ? why.names[0]! : `these ${why.names.length} services`}`}</Empty>;
    case "period": return <Empty {...said} note={why.last && `Last one ${why.last}`} action={why.last && why.onGo && <Button onClick={why.onGo}>{`Go to ${why.last}`}</Button>}>{`${none} in this period`}</Empty>;
    case "calm": return <Empty {...said} note={why.note}>{why.says}</Empty>;
    case "never": return <Empty {...said} action={why.how}>{`${none} yet`}</Empty>;
    case "closed": return <Empty {...said} kind="lock" note={why.ask && `Ask ${why.ask}`}>{one ? `Your role cannot see this ${one}` : "Your role cannot see this"}</Empty>;
  }
}

/** It should be there and is not. */
export function Failed({ title, onRetry, working, shape }: { title: string; onRetry: () => void; working?: boolean; shape?: Shape }) {
  return <Said bad title={title} shape={shape} action={<Button icon="retry" working={working} onClick={onRetry}>Try again</Button>} />;
}

function Said({ bad, title, kind = "find", note, action, behind, shape = "rows", quiet }: Said & { bad?: boolean; title: string }) {
  const place = use(Place);
  if (place === "block") return <div className={css.note} role={bad ? "alert" : undefined}><p className={bad ? css.strong : undefined}>{nameIn(title)}</p>{note && <p>{nameIn(note)}</p>}{action}</div>;
  const panel = (
    <div className={css.veil} role={bad ? "alert" : undefined} data-nothing="" data-quiet={quiet || undefined} data-away={bad || undefined}>
      <section className={css.panel} aria-label={title}>
        {!quiet && <PixelBoard kind={bad ? "alert" : kind} bad={bad} />}
        <div className={css.said}><div><h2>{nameIn(title)}</h2>{note && <p>{nameIn(note)}</p>}</div>{action}</div>
      </section>
    </div>
  );
  // It is a picture of the page: nothing in it can be reached or is read aloud.
  if (behind) return <div className={css.awaited} data-still=""><div className={css.awaited} inert>{behind}</div>{panel}</div>;
  if (place === "drawn") return panel;
  return (
    <div className={css.whole}>
      {shape !== "rows" && shape !== "pairs" && <Ghost shape={shape} still />}
      <div className={css.rows}><Ghost shape="rows" lines={24} still /></div>
      {panel}
    </div>
  );
}

/** Under a list that is only the first of many: "The latest 200 of 1,340". */
export const Note = ({ children }: { /** Left out while it is not known. */ children?: string }) => <div className={css.note}><p>{children === undefined ? <Hole w={148} /> : nameIn(children)}</p></div>;

/** Over data that has stopped moving. Not an alarm for each block: one line, the hour, and a new try. */
export function Stale({ since, onRetry }: { since: number; onRetry: () => void }) {
  return <div className={css.stale} role="status"><span>{`No answer since ${moment(since, 60_000, [since, since], false)}`}</span><Button kind="quiet" onClick={onRetry}>Try again</Button></div>;
}
