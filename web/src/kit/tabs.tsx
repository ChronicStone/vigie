import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { glide, Hole, useCounts } from "./arrive.tsx";
import { Read } from "./ident.tsx";
import { useMore } from "./more.ts";
import css from "./tabs.module.css";

/** Two to seven lists in one block, in its header: `<Block title="Alerts" tabs={<Tabs … />}>`. The one that is on is a filled cell. On a phone they slide. `waiting`: their names are here, how many are in each is not. */
export function Tabs<Value extends string>({ label, tabs, value, onChange, waiting = false }: { /** Said, not drawn. */ label: string; tabs: readonly { value: Value; label: string; /** How many are in it. */ count?: number; /** Those in it need a person: their number is in the red. */ isBad?: boolean }[]; value: Value; onChange: (value: Value) => void; waiting?: boolean }) {
  const id = useId();
  // On a phone they slide: the one that is on is never half outside, nor when others come later. Only the strip moves, never the page around it.
  const many = tabs.length;
  useEffect(() => {
    const tab = document.getElementById(id + value);
    const strip = tab?.parentElement;
    if (strip) strip.scrollLeft += tab.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - tab.offsetWidth) / 2;
  }, [id, value, many]);
  // The filled cell goes from the tab one leaves to the one that is pressed.
  const left = useRef(value);
  useLayoutEffect(() => {
    const [was, tab] = [document.getElementById(id + left.current), document.getElementById(id + value)];
    left.current = value;
    if (was && tab && was !== tab) glide(tab.firstElementChild, `translateX(${was.offsetLeft - tab.offsetLeft}px) scaleX(${was.offsetWidth / tab.offsetWidth})`);
  }, [id, value]);
  // The next wait leaves each of them the room it takes now.
  const strip = useRef<HTMLSpanElement>(null);
  useMore(strip);
  const last = useCounts(strip, label, tabs.map(({ count }) => (waiting ? undefined : count)));
  const at = tabs.findIndex((tab) => tab.value === value);
  const onKeyDown = (event: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length]!;
    onChange(next.value);
    document.getElementById(id + next.value)?.focus();
  };
  return (
    <span ref={strip} className={css.tabs} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((tab, i) => (
        <button key={tab.value} id={id + tab.value} type="button" role="tab" className={css.tab} aria-selected={tab.value === value} tabIndex={tab.value === value ? 0 : -1} onClick={() => onChange(tab.value)}>
          {tab.value === value && <i aria-hidden="true" />}
          <Read>{tab.label}</Read>
          {!waiting && tab.count !== undefined ? <small data-bad={(tab.isBad && tab.count > 0) || undefined}>{tab.count.toLocaleString("en-GB")}</small> : last[i] ? <small data-wait=""><Hole w={last[i]} /></small> : null}
        </button>
      ))}
    </span>
  );
}
