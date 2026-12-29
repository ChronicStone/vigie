import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Icon } from "./icon.tsx";
import css from "./table.module.css";

type Order<T> = () => readonly T[];
export type Picks<T> = ReturnType<typeof usePicks<T>>;

/**
 * The rows that somebody picked in a table, for what is done to all of them: `<Table picks={picks} />`, and the bar over it says how many and what can be done.
 * A press on a box picks one, with Shift every row from the last one to it, in the order on screen. On the row you are on, Space or X. Escape lets go of all.
 * `list`: which list these are the rows of, its place and its filters. What was picked in another one is not picked in it, nor is a row that left it.
 * `able`: which rows can be, since what is done must hold for each of them. null: none of them, now. Keep it outside the component.
 */
export function usePicks<T>({ list, rows, rowId, able, named = rowId }: { list: string; rows: readonly T[] | undefined; rowId: (row: T) => string; able: ((row: T) => boolean) | null; /** Said to a screen reader: "Pick order_7862". */ named?: (row: T) => string }) {
  /** `whole`: not the ones on the page, all that match, those the page has no room for too. */
  const [held, hold] = useState<{ list: string; ids: ReadonlySet<string>; whole: boolean }>({ list, ids: new Set(), whole: false });
  const isHere = held.list === list;
  const whole = isHere && held.whole;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- how a row is named does not change.
  const picked = useMemo((): ReadonlySet<string> => new Set(isHere && held.ids.size ? rows?.map(rowId).filter((id) => held.ids.has(id)) : []), [rows, held, isHere]);
  const last = useRef<string>(undefined);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- how a row is named does not change.
  const shown = useMemo(() => (able && rows ? [...new Set(rows.filter(able).map(rowId))] : []), [rows, able]);
  const set = useCallback((ids: ReadonlySet<string>, all = false) => hold({ list, ids, whole: all }), [list]);
  const clear = useCallback(() => { last.current = undefined; set(new Set()); }, [set]);
  const toggle = (row: T, stretch: boolean, order: Order<T>) => {
    const id = rowId(row);
    const next = new Set(picked);
    const list = stretch ? order() : [];
    const [from, to] = [list.findIndex((one) => rowId(one) === last.current), list.indexOf(row)];
    if (from >= 0 && to >= 0) for (const one of list.slice(Math.min(from, to), Math.max(from, to) + 1)) { if (able?.(one)) next.add(rowId(one)); }
    else if (next.has(id)) next.delete(id);
    else if (able?.(row)) next.add(id);
    last.current = id;
    set(next);
  };
  return {
    on: able !== null, able, named, picked, whole, clear, toggle,
    has: (row: T) => picked.has(rowId(row)),
    /** Every row of the page is. */
    everyShown: shown.length > 0 && shown.every((id) => picked.has(id)),
    someShown: shown.length > 0,
    pickShown: () => set(new Set(shown)),
    pickWhole: () => set(new Set(shown), true),
    /** A key of the table: true when it was for the picks. */
    press: (event: KeyboardEvent, row: T | undefined, order: Order<T>) => {
      if (!able) return false;
      if (event.key === "Escape" && picked.size) { clear(); return true; }
      if (!row || !(event.key === " " || event.key.toLowerCase() === "x")) return false;
      toggle(row, event.shiftKey, order);
      return true;
    },
  };
}

function Box({ on, some = false, label, tabIndex, onPress }: { on: boolean; some?: boolean; label: string; tabIndex: number; onPress: (event: MouseEvent) => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={some ? "mixed" : on} aria-label={label} tabIndex={tabIndex} className={css.pick} onClick={(event) => { event.stopPropagation(); onPress(event); }} onDoubleClick={(event) => event.stopPropagation()}>
      <i>{on && <Icon name="check" size={12} />}</i>
    </button>
  );
}

/** Before the name of a row, in the margin. The table draws it. */
export function PickBox<T>({ of, row, order }: { of: Picks<T>; row: T; order: Order<T> }) {
  return of.able?.(row) ? <Box on={of.has(row)} label={`Pick ${of.named(row)}`} tabIndex={-1} onPress={({ shiftKey }) => of.toggle(row, shiftKey, order)} /> : null;
}

/** At the head: all of the page, or none. */
export function PickAll<T>({ of }: { of: Picks<T> }) {
  return of.someShown ? <Box on={of.everyShown} some={!of.everyShown && of.picked.size > 0} label="Pick every row of the page" tabIndex={0} onPress={() => (of.everyShown ? of.clear() : of.pickShown())} /> : null;
}
