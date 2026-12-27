import type { EventFigures } from "@server/api/events.ts";
import { hasTerm, termOf } from "@web/lib/query.ts";
import { count } from "@web/lib/say.ts";
import { IconButton, Level, Menu, MenuCheck, MenuLine, Narrow, Ticks, type Tick } from "../kit/index.ts";
import css from "./events.module.css";
import { labelOf, valueSaid } from "./words.ts";

export type Rail = EventFigures["rail"];
type Given = { q: string; onPress: (field: string, value: string) => void };
const ticked = (q: string, { field, values }: Rail[number]) => values.filter(({ value }) => hasTerm(q, termOf(field, value))).map(({ value }) => value);
const tickOf = (field: string, { value, lines }: Rail[number]["values"][number]): Tick => ({ id: value, name: field === "level" ? <Level>{value}</Level> : valueSaid(field, value), as: field === "version" ? "release" : undefined, figure: count(lines, "short"), bad: field === "level" && value === "error" });

/** What splits these events best, and how many have each value. Pressed, only those stay. `names`: the fields to come. */
export function Values({ of, names, q, onPress }: { of: Rail | undefined; names: readonly string[] } & Given) {
  return (
    <Narrow label="Show only">
      {of ? of.map((one) => <Ticks key={one.field} title={labelOf(one.field)} rows={one.values.map((value) => tickOf(one.field, value))} on={ticked(q, one)} onPress={(value) => onPress(one.field, value)} />)
        : names.map((field) => <Ticks key={field} title={labelOf(field)} on={[]} waiting />)}
    </Narrow>
  );
}

/** The same in the bar, where its column has no room. */
export function ValuesMenu({ of, q, onPress }: { of?: Rail } & Given) {
  return (
    <span className={css.less}>
      <Menu align="end" trigger={<IconButton icon="filter" label="Show only" disabled={!of} />}>
        {of?.flatMap((one, nth) => [
          ...(nth ? [<MenuLine key={`before ${one.field}`} />] : []),
          ...one.values.map(({ value }) => <MenuCheck key={`${one.field} ${value}`} on={hasTerm(q, termOf(one.field, value))} onChange={() => onPress(one.field, value)}>{valueSaid(one.field, value)}</MenuCheck>),
        ])}
      </Menu>
    </span>
  );
}
