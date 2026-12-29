import { expect, test } from "bun:test";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type Picks, usePicks } from "../../web/src/kit/picks.tsx";

type Run = { id: string };
type Shown = { list: string; rows: readonly Run[] };
const runs = (...ids: string[]) => ids.map((id) => ({ id }));
const idOf = ({ id }: Run) => id;
const always = () => true;

/** One screen after another, with what is pressed on each. Says what is picked at the end. */
function after(steps: readonly (Shown & { press?: (picks: Picks<Run>) => void })[]) {
  let told: { picked: string[]; whole: boolean } | undefined;
  function Screen() {
    const [at, go] = useState(0);
    const [pressed, press] = useState(-1);
    const { list, rows, press: act } = steps[at]!;
    const picks = usePicks({ list, rows, rowId: idOf, able: always });
    if (pressed < at) { press(at); act?.(picks); }
    else if (at < steps.length - 1) go(at + 1);
    else told = { picked: [...picks.picked], whole: picks.whole };
    return null;
  }
  renderToStaticMarkup(createElement(Screen));
  return told;
}

const all = (picks: Picks<Run>) => picks.pickWhole();
test("what was picked belongs to its list: another one begins with nothing picked", () => {
  expect(after([{ list: "PRD", rows: runs("a", "b"), press: all }, { list: "PRD", rows: runs("a", "b") }])).toEqual({ picked: ["a", "b"], whole: true });
  // The same run in another place is another run, and "all that match" would be all of that place.
  expect(after([{ list: "PRD", rows: runs("a", "b"), press: all }, { list: "STG", rows: runs("a", "b") }])).toEqual({ picked: [], whole: false });
  expect(after([{ list: "PRD", rows: runs("a", "b"), press: all }, { list: "STG", rows: [] }])).toEqual({ picked: [], whole: false });
});

test("a row that left the list is not picked", () => {
  expect(after([{ list: "PRD", rows: runs("a", "b"), press: (picks) => picks.pickShown() }, { list: "PRD", rows: runs("b", "c") }])).toEqual({ picked: ["b"], whole: false });
});
