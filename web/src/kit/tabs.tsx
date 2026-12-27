import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { Hole, useCounts } from "./arrive.tsx";
import { Read } from "./ident.tsx";
import css from "./tabs.module.css";

type TabsProps<Value extends string> = { /** Said, not drawn. */ label: string; tabs: readonly { value: Value; label: string; /** How many are in it. */ count?: number }[]; value: Value; onChange: (value: Value) => void; /** Their names are here, how many are in each is not. */ waiting?: boolean };

/** Two to five lists in one block, as its title: `<Block title={<Tabs … />}>`. The one line of the app that is thick is under the tab that is on. */
export function Tabs<Value extends string>(props: TabsProps<Value>) {
  return <Strip {...props} />;
}

/** What a whole list is cut into, in a ruled line under the bar: a cell for each, and how many it holds. The one that is on is lit. On a phone they slide. */
export function Filters<Value extends string>(props: TabsProps<Value>) {
  return <Strip {...props} ruled />;
}

function Strip<Value extends string>({ label, tabs, value, onChange, waiting = false, ruled }: TabsProps<Value> & { ruled?: true }) {
  const id = useId();
  // On a phone they slide: the one that is on is never half outside. Only the strip moves, never the page around it.
  useEffect(() => {
    const tab = document.getElementById(id + value);
    const strip = tab?.parentElement;
    if (strip) strip.scrollLeft += tab.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - tab.offsetWidth) / 2;
  }, [id, value]);
  // The next wait leaves each of them the room it takes now.
  const strip = useRef<HTMLSpanElement>(null);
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
    <span ref={strip} className={ruled ? css.filters : css.tabs} data-piece={ruled && "filters"} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((tab, i) => (
        <button key={tab.value} id={id + tab.value} type="button" role="tab" className={css.tab} aria-selected={tab.value === value} tabIndex={tab.value === value ? 0 : -1} onClick={() => onChange(tab.value)}>
          <Read>{tab.label}</Read>
          {!waiting && tab.count !== undefined ? <small>{tab.count.toLocaleString("en-GB")}</small> : last[i] || (waiting && ruled) ? <small data-wait=""><Hole w={last[i] || 15} /></small> : null}
        </button>
      ))}
    </span>
  );
}
