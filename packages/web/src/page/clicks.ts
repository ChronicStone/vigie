import { type Acts } from "./acts.ts";
import { isKnown } from "../known.ts";
import { isLive, now } from "./clock.ts";
import { pressed } from "./look.ts";
import { type Fields } from "./send.ts";

/**
 * A button that does nothing, and one that people press again because it does not answer. Something happened when the page
 * changed, asked for something, went somewhere or opened something. The page is looked at for a second after a click, and
 * not otherwise.
 */
const PATIENCE = 1_000;
/** Pressed again this often, in so many ms, they do not believe it. */
const AGAIN = 3;
const SOON = 2_000;
/** They work without a change of the page: a file, a mail, a menu that the browser opens. */
const ELSEWHERE = "a[target=_blank],a[download],a[href^='#'],a:not([href^='/']):not([href^=http]),[popovertarget],[commandfor],video,audio,canvas,iframe,[disabled]";

/** What is no change of the page. One that throws did something too, and that is said as an error. */
const HAPPENED = ["scroll", "blur", "toggle", "copy", "pagehide", "error", "unhandledrejection"];

export function watchClicks({ acts, note, pressed: told, report, isApart }: { acts: Acts; isApart: () => boolean; pressed: (press: ReturnType<Acts["pressed"]>, testId?: string) => void; note: (crumb: Fields) => void; report?: (fields: Fields) => void }) {
  let last: { element: Element; times: number[]; said?: boolean } | undefined;
  return (event: Event, around: EventTarget[]) => {
    const { target, isTrusted } = event;
    if (!isTrusted || !(target instanceof Element) || isApart()) return;
    const { element, says, fills, named } = pressed(target, around);
    note({ category: "ui.click", says });
    if (fills) return;
    const click = acts.pressed(says);
    const testId = element.closest<HTMLElement>("[data-testid]")?.dataset.testid;
    // `row-7781` is the name of someone's order.
    if (named) told(click, testId && isKnown(testId) ? testId : undefined);
    if (!report || element.closest(ELSEWHERE)) return;
    const at = now();
    if (last?.element !== element) last = { element, times: [] };
    const one = last;
    one.times = [...one.times.filter((time) => at - time < SOON), at];
    const ignored = (why: string) => {
      if (one.said) return;
      one.said = true;
      report({ operation: "page.click_ignored", level: "warn", message: `${says} ${why}`, "click.on": says, "click.times": one.times.length, reason: why === "did nothing" ? "NOTHING_HAPPENED" : "STILL_WAITING" });
    };
    if (one.times.length >= AGAIN && acts.waits()) ignored("was pressed again, still waiting");
    // What came of one that was pressed before this file was there, nobody has seen.
    if (!isLive()) return;
    // Something that looks as if it can be pressed. A paragraph does not.
    if (!element.matches("button,a,[role]") && getComputedStyle(element).cursor !== "pointer") return;
    const [address, focus] = [location.href, document.activeElement];
    let changed = false;
    const observer = new MutationObserver(() => {
      changed = true;
      observer.disconnect();
    });
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    const over = () => {
      changed = true;
    };
    for (const name of HAPPENED) addEventListener(name, over, { capture: true, once: true });
    setTimeout(() => {
      observer.disconnect();
      for (const name of HAPPENED) removeEventListener(name, over, true);
      if (!changed && !click.act && address === location.href && focus === document.activeElement && !getSelection()?.toString()) ignored("did nothing");
    }, PATIENCE);
  };
}
