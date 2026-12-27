import { now } from "./clock.ts";
import { fileOf, placeOf, pressed, round } from "./look.ts";
import { type Fields } from "./send.ts";

/**
 * How it felt, by the definitions of Google's web-vitals, with the element to look at. They are read when the view ends.
 * A view inside the app has its own INP and CLS, which web-vitals would give to the page it began with.
 */
type Shift = PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node | null; currentRect: DOMRectReadOnly }[] };
type Painted = PerformanceEntry & { element?: Element | null; url?: string };
type Pressed = PerformanceEventTiming & { interactionId?: number };
type Frame = PerformanceEntry & { scripts?: (PerformanceEntry & { invoker?: string; sourceURL?: string; sourceFunctionName?: string })[] };
type Navigation = PerformanceNavigationTiming & { activationStart?: number };

function watch<Entry extends PerformanceEntry>(type: string, each: (entry: Entry) => void, more = {}) {
  /** The browser kept them since the start. What came after the moment that is read now is for later. */
  let waiting: Entry[] = [];
  const read = (entries: PerformanceEntryList) => {
    const all = [...waiting, ...(entries as Entry[])];
    waiting = [];
    for (const entry of all) {
      if (entry.startTime > now()) waiting.push(entry);
      else each(entry);
    }
  };
  try {
    const observer = new PerformanceObserver((list) => read(list.getEntries()));
    observer.observe({ type, buffered: true, ...more });
    return () => read(observer.takeRecords());
  } catch {
    // This browser does not measure it.
    return () => {};
  }
}
/** `BUTTON#row-7781.onclick` is `BUTTON.onclick`, and `IMG[src=…].onload` is `IMG.onload`. The address of a script is said already. */
const nameOf = (invoker = "") => (invoker.includes("://") && !invoker.includes("[") ? "" : invoker.replace(/\[.*\]|#[^.]*/g, ""));
const area = ({ currentRect: { width, height } }: NonNullable<Shift["sources"]>[number]) => width * height;
/** Of fifty presses, one may be slow for a reason that is not the page. */
const FORGIVEN = 50;
const MOST_FRAMES = 30;
/** Safari and Firefox do not say what moved. That is not the same as nothing moved. */
const SEES_MOVES = PerformanceObserver.supportedEntryTypes?.includes("layout-shift");

export function watchVitals(wasHidden: boolean) {
  const navigation = performance.getEntriesByType("navigation")[0] as Navigation | undefined;
  /** A page that was made ready before anyone asked for it is waited for from the moment they did. */
  const from = navigation?.activationStart ?? 0;
  /** What a page paints while nobody looks is no wait. */
  let hiddenAt = wasHidden ? 0 : Infinity;

  let largest: { at: number; where: string; url?: string } | undefined;
  let fcp = 0;
  let blocked = 0;
  let [cls, open, opened, last] = [0, 0, 0, 0];
  let moved: { by: number; where?: string } = { by: 0 };
  let presses = new Map<number, { entry: Pressed; on?: string }>();
  let frames: Frame[] = [];

  const flushes = [
    // Where it is, is read now: later it may not be on the page any more.
    watch<Painted>("largest-contentful-paint", ({ startTime: at, element, url }) => void (at < hiddenAt && (largest = { at, url, where: `${placeOf(element)} ${url ? fileOf(url) : ""}`.trim() }))),
    watch("paint", ({ name, startTime }) => void (name === "first-contentful-paint" && startTime < hiddenAt && (fcp = startTime - from))),
    watch<Shift>("layout-shift", ({ value, startTime, hadRecentInput, sources }) => {
      if (hadRecentInput) return;
      // Shifts that follow each other are one, for five seconds at most.
      if (startTime - last > 1_000 || startTime - opened > 5_000) [open, opened] = [0, startTime];
      last = startTime;
      open += value;
      cls = Math.max(cls, open);
      if (value > moved.by) moved = { by: value, where: placeOf(sources?.toSorted((a, b) => area(b) - area(a))[0]?.node) || undefined };
    }),
    ...["event", "first-input"].map((type) =>
      watch<Pressed>(
        type,
        (entry) => {
          const { interactionId: id, target, duration } = entry;
          if (!id || duration <= (presses.get(id)?.entry.duration ?? 0)) return;
          const element = target?.nodeType === 1 ? (target as Element) : target?.parentElement;
          presses.set(id, { entry, on: element ? pressed(element).says : presses.get(id)?.on });
        },
        { durationThreshold: 40 },
      ),
    ),
    watch("longtask", ({ duration }) => void (blocked += duration - 50)),
    watch<Frame>("long-animation-frame", (entry) => void (frames = [...frames, entry].slice(-MOST_FRAMES))),
  ];

  /** Which script ran while they waited. */
  function scriptOf({ startTime, duration }: Pressed) {
    const during = frames.filter((frame) => frame.startTime < startTime + duration && frame.startTime + frame.duration > startTime);
    const script = during.flatMap(({ scripts = [] }) => scripts).toSorted((a, b) => b.duration - a.duration)[0];
    return script && { "vitals.inpScript": [script.sourceURL && fileOf(script.sourceURL), script.sourceFunctionName || nameOf(script.invoker)].filter(Boolean).join(" "), "vitals.inpScriptMs": round(script.duration) };
  }

  return {
    hidden: () => void (hiddenAt = Math.min(hiddenAt, now())),
    /** Of the load alone. */
    load(): Fields & { waited: number } {
      for (const flush of flushes) flush();
      const files = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
      const scripts = files.filter(({ name, startTime }) => /\.m?js(\?|$)/.test(name) && startTime < (navigation?.loadEventEnd || Infinity));
      const picture = files.find(({ name }) => name === largest?.url);
      const when = (at: number | undefined) => (at === undefined ? undefined : round(Math.max(0, at - from)));
      const waited = largest ? Math.max(0, largest.at - from) : fcp;
      return {
        waited,
        "vitals.lcp": largest && round(waited),
        "vitals.lcpElement": largest?.where || undefined,
        "vitals.fcp": round(fcp) || undefined,
        "vitals.ttfb": navigation && round(Math.max(0, navigation.responseStart - from)),
        // When each part of the load was, from the moment they asked.
        "load.htmlEnd": when(navigation?.responseEnd),
        "load.scriptsStart": scripts.length ? when(Math.min(...scripts.map(({ startTime }) => startTime))) : undefined,
        "load.scriptsEnd": scripts.length ? when(Math.max(...scripts.map(({ responseEnd }) => responseEnd))) : undefined,
        "load.largestFile": picture && fileOf(picture.name),
        "load.largestStart": when(picture?.startTime),
        "load.largestEnd": when(picture?.responseEnd),
        "page.cached": navigation?.transferSize === 0 || undefined,
      };
    },
    /** Since the last time it was asked. */
    take(): Fields {
      for (const flush of flushes) flush();
      const longest = [...presses.values()].toSorted((a, b) => b.entry.duration - a.entry.duration);
      const slow = longest[Math.min(longest.length - 1, Math.floor(presses.size / FORGIVEN))];
      const said: Fields = {
        "vitals.cls": SEES_MOVES ? Math.round(cls * 1e4) / 1e4 : undefined,
        "vitals.clsElement": moved.where,
        "vitals.inp": slow?.entry.duration,
        "vitals.inpElement": slow?.on,
        ...(slow && scriptOf(slow.entry)),
        "page.blockedMs": Math.round(blocked) || undefined,
      };
      [cls, open, blocked, presses, frames, moved] = [0, 0, 0, new Map(), [], { by: 0 }];
      return said;
    },
  };
}
