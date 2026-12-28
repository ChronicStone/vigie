import { use, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { nameIn } from "./ident.tsx";
import { ARRIVE, Coming, Hole, lastTime, Light, onPage } from "./arrive.tsx";
import { askAll, Awaited, LOST, phaseOf, Quiet, SLOW, Tell, type Trouble, useMissing, useTellLost } from "./answer.ts";
import { Button, IconButton } from "./button.tsx";
import { type Kind, PixelIcon } from "./pixel.tsx";
import { Place } from "./place.ts";
import css from "./states.module.css";

/** What a block waits for: the shape a query of the app has. */
export interface Asked<T> {
  data: T | undefined;
  error: unknown;
  isFetching: boolean;
  dataUpdatedAt: number;
  /** What stands there is the answer of a moment ago, while the newest is asked. */
  isPlaceholderData?: boolean;
  refetch: () => unknown;
}

/**
 * Draws the answer of a question, or says why there is none.
 * `waiting`: the same pieces without their answer, `<Chart waiting title="p95" />`, `<Pairs waiting={["Runs on"]} />`. Each stands at its own size, so nothing moves when it comes, and each arrives once.
 * When nothing answers the same drawing stands still, and the header of the block says so: of this one, or of the one that holds the light when the whole page waits.
 * Figures once shown stay as they are: when the newest do not come, `Live` says it for the page.
 */
export function Answer<T>({ of, waiting, children }: { of: Asked<T>; waiting?: ReactNode; children: (data: T) => ReactNode }) {
  const place = use(Place);
  const isPage = place !== "block";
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
  const error = has && !of.isPlaceholderData ? of.error : (of.error ?? last);
  if (error !== last) setLast(error);
  const [since, setSince] = useState(of.dataUpdatedAt);
  if (of.dataUpdatedAt > since) setSince(of.dataUpdatedAt);
  const refused = error !== null && statusOf(error) < 500;
  const phase = phaseOf({ has, refused, down: error !== null && !refused, waited });
  const asks = of.isFetching && waited < LOST;
  useTellLost(phase === "stale", { since, asks, retry: of.refetch });

  // Asking again changes neither: it is not there, or not for this person.
  const isNo = phase === "failed" && [403, 404].includes(statusOf(error));
  const isMissing = (phase === "unreachable" || phase === "failed") && !isNo;
  const isNothing = useMissing(!has && !of.isFetching && error === null ? undefined : isMissing, of.refetch);
  const says = saidOf(error);
  const isAway = isNothing || error === null || error instanceof TypeError || statusOf(error) === 503 || isPageOfAnother(error);
  const trouble = useMemo<Trouble | null>(() => (isMissing ? { away: isAway, says, working: asks, retry: askAll } : null), [isMissing, isAway, says, asks]);
  // Outside a block there is no header to say it in: it is said over what waits.
  const above = use(Tell);
  const [own, tell] = useState<Trouble | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!trouble) return;
    // What holds the light says it for all of them. A page has such a place in each of its blocks.
    if (isPage ? box.current!.querySelector("[data-light]") !== null : above !== null && trouble.away) return;
    (above ?? tell)(trouble);
    return () => (above ?? tell)(null);
  }, [isPage, trouble, above]);
  const isSlow = phase === "slow";
  // Nothing answers around it: so it is here.
  const { trouble: around, rests } = use(Awaited);
  const wait = useMemo(() => ({ isSlow, trouble: trouble ?? around, isPage, rests }), [isSlow, trouble, around, isPage, rests]);

  if (isNo) return <Empty kind={statusOf(error) === 403 ? "lock" : "find"} note={halvesOf(says)[1]}>{halvesOf(says)[0] ?? "Not found"}</Empty>;
  // The page and its wait are one tree: what somebody typed or opened while it waited is still there when the answer comes.
  return (
    <div ref={box} className={css.awaited} role={has || trouble ? undefined : "status"} aria-label={has || trouble ? undefined : isSlow ? "Still loading" : "Loading"} data-still={trouble ? "" : undefined}>
      {own && <InTrouble of={own} />}
      <Awaited value={!has ? wait : rests ? RESTS : HERE}><Tell value={above ?? tell}>{!has && place === "cards" && <Light rank={2} />}<Coming value={coming}>{has ? children(of.data as T) : waiting}</Coming>{!has && !isPage && <Light rank={2} top="var(--k-block-head)" />}</Tell></Awaited>
    </div>
  );
}
const HERE = {};

/** The place of a `<Table fit>` whose code has not come yet, as tall as it was the last time. */
export const Room = ({ label, most, tall }: { /** The one of the table. */ label: string; most: number; /** As the rows of the table. */ tall?: boolean }) => <div className={css.room} data-tall={tall || undefined} style={{ "--rows": Math.max(1, Math.min(most, lastTime(onPage(`rows ${label}`)) ?? most)) } as CSSProperties} aria-busy="true" />;

/** 500 when nothing answered, or what did is no answer. */
export const statusOf = (error: unknown) => Number((error instanceof Error ? error.message : "").match(/^(\d{3})\|/)?.[1] ?? 500);
/** What the server wrote for a person comes with its status in front. Anything else is a machine talking to another. One sentence alone has no full stop, two have. */
export const saidOf = (error: unknown) => (error instanceof Error ? /^\d{3}\|(.+)/s.exec(error.message)?.[1]!.replace(/^([^.]+)\.$/s, "$1") : undefined);

/** What stands in front of Vigie answered in its place, with a page of its own: a 502. */
const isPageOfAnother = (error: unknown) => error instanceof Error && /^\s*</.test(error.message);

/** The first sentence is the title, which is one line. What follows is read under it. */
const halvesOf = (words = ""): readonly [string?, string?] => { const at = words.indexOf(". "); return at < 0 ? [words || undefined] : [words.slice(0, at), words.slice(at + 2).replace(/^([^.]+)\.$/s, "$1")]; };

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

/** What a block, or a page, is in one line: the state in two or three words, one fact that is still true, and at the end the way out of it. Never a line in the middle of nothing. */
export function StateBand({ tone, kind, detail, action, children }: { tone?: "bad"; /** Where it is all there is, it is a block of its own, and has its icon. */ kind?: Kind; detail?: ReactNode; /** One button, or the line of code with its Copy. */ action?: ReactNode; children: ReactNode }) {
  const isPage = use(Place) !== "block";
  const bad = tone === "bad";
  return (
    <div data-piece="band" className={css.band} data-tone={tone} data-alone={isPage || undefined} data-nothing="" role={bad ? "alert" : undefined}>
      {(bad || (isPage && kind)) && <PixelIcon kind={bad ? "alert" : kind!} head bad={bad} />}
      <h2>{children}</h2>
      {detail && <p title={typeof detail === "string" ? detail : undefined}>{detail}</p>}
      {action && <span className={css.action}>{action}</span>}
    </div>
  );
}

/** The header of a block that has nothing to show. `title`: its own name, which stays when it is this one alone that did not come. */
export function InTrouble({ of: { away, says, working, retry, close }, title }: { of: Trouble; title?: ReactNode }) {
  const [said, more] = halvesOf(says);
  const alone = !away && !close && title;
  return <StateBand tone="bad" detail={alone ? (said ?? "did not load") : more} action={<>{retry && <Button folds icon="retry" working={working} onClick={retry}>Try again</Button>}{close && <IconButton kind="quiet" icon="close" label="Close" onClick={close} />}</>}>{alone ? title : (said ?? (away ? "Vigie does not answer" : "This did not load"))}</StateBand>;
}

/** Nothing to show, and that is fine. The words say what is absent: "No run failed". The action is the way to have some, if there is one. `behind`: the page to come, in its own pieces, each with `waiting`. It stands still under what is said. */
export function Empty({ children, kind = "find", note, action, behind }: { children: string; kind?: Kind; /** One line more, only when it helps. */ note?: ReactNode; /** The way to have some. */ action?: ReactNode; behind?: ReactNode }) {
  const band = <StateBand kind={kind} detail={note && nameIn(note)} action={action}>{nameIn(children)}</StateBand>;
  if (!behind) return band;
  // It is a picture of the page: nothing in it can be reached or is read aloud.
  return <>{band}<div className={css.awaited} data-still="" inert><Awaited value={RESTS}>{behind}</Awaited></div></>;
}
const RESTS = { rests: true };
/** Around the page of a thing that did nothing in the period. `<ObjectHeader>` says it under the name, with the way to the last time, and its figures are dashes. What still waits in the page is still: nothing will come. */
export function Idle({ says, last, onGo, children }: { /** "This query did not run in this period" */ says: string; /** "18:18" */ last?: string; onGo?: () => void; children: ReactNode }) {
  const quiet = useMemo(() => ({ says, last, onGo }), [says, last, onGo]);
  return <div className={css.awaited} data-still=""><Quiet value={quiet}><Awaited value={RESTS}>{children}</Awaited></Quiet></div>;
}
/** The line of it, in the header. */
export function QuietBand() {
  const quiet = use(Quiet);
  return quiet && <Place value="block"><StateBand detail={quiet.last && `Last one ${quiet.last}`} action={quiet.last && quiet.onGo && <Button onClick={quiet.onGo}>{`Go to ${quiet.last}`}</Button>}>{quiet.says}</StateBand></Place>;
}
/** A block that had nothing to show the last time, while it asks again. */
export const EmptyToCome = () => <div data-piece="band" className={css.band} aria-hidden="true"><Hole w={132} /></div>;

/** There are some, and none is what the reader looks for. One sentence for every list, and one way back. */
export function Unmatched({ text, last, onClear }: { /** What was typed. Left out for filters. */ text?: string; /** When there was one before this period: "27 Dec 13:01". */ last?: string; onClear: () => void }) {
  return <Empty note={last && `Last one ${last}`} action={<Button onClick={onClear}>Show all</Button>}>{text ? `Nothing matches "${text}"` : "Nothing matches"}</Empty>;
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
export function None({ one, why, kind }: { one?: string; why: Why; kind?: Kind }) {
  const none = one ? `No ${one}` : "Nothing";
  switch (why.is) {
    case "narrowed": return <Unmatched text={why.text} onClear={why.onClear} />;
    case "services": return <Empty kind={kind} action={<Button onClick={why.onClear}>All services</Button>}>{`${none} from ${why.names.length === 1 ? why.names[0]! : `these ${why.names.length} services`}`}</Empty>;
    case "period": return <Empty kind={kind} note={why.last && `Last one ${why.last}`} action={why.last && why.onGo && <Button onClick={why.onGo}>{`Go to ${why.last}`}</Button>}>{`${none} in this period`}</Empty>;
    case "calm": return <Empty kind={kind} note={why.note}>{why.says}</Empty>;
    case "never": return <Empty kind={kind} action={why.how}>{`${none} yet`}</Empty>;
    case "closed": return <Empty kind="lock" note={why.ask && `Ask ${why.ask}`}>{one ? `Your role cannot see this ${one}` : "Your role cannot see this"}</Empty>;
  }
}

/** It should be there and is not. */
export function Failed({ title, onRetry, working }: { title: string; onRetry: () => void; working?: boolean }) {
  return <StateBand tone="bad" action={<Button folds icon="retry" working={working} onClick={onRetry}>Try again</Button>}>{nameIn(title)}</StateBand>;
}

/** Under a list that is only the first of many: "The latest 200 of 1,340". */
export const Note = ({ children }: { /** Left out while it is not known. */ children?: string }) => <div className={css.note}><p>{children === undefined ? <Hole w={148} /> : nameIn(children)}</p></div>;
