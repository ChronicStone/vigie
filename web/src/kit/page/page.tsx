import { useEffect, useState } from "react";
import { Crumbs } from "../crumbs.tsx";
import { Kit, type Theme } from "../kit.tsx";
import { Segmented } from "../segmented.tsx";
import { Board } from "./board.tsx";
import { forceStates } from "./forced-states.ts";
import css from "./page.module.css";
import { Lanes } from "./lanes.tsx";
import { Limits } from "./limits.tsx";
import { Hundred, Moments } from "./moments.tsx";
import { Controls, Reading, Rows, Waiting } from "./pieces.tsx";
import { Nothings, Things } from "./things.tsx";
import { Led, Queue } from "./queue.tsx";
import { Settings } from "./settings.tsx";
import { Small } from "./small.tsx";
import { Visits } from "./visits.tsx";

const THEMES = [{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }] as const;

/** One alone: /kit#reading, /kit#moments&light. The hundred charts are there only when they are asked for. */
const PARTS = { moments: Moments, queue: Queue, led: Led, board: Board, things: Things, small: Small, limits: Limits, lanes: Lanes, visits: Visits, nothings: Nothings, settings: Settings, controls: Controls, reading: Reading, rows: Rows, waiting: Waiting, hundred: Hundred };
const ALL = (Object.keys(PARTS) as (keyof typeof PARTS)[]).filter((name) => name !== "hundred");

/** Every piece of the kit, in every state, first as real pages then one by one. */
export default function KitPage() {
  const [theme, setTheme] = useState<Theme>(() => (location.hash.includes("light") ? "light" : "dark"));
  const part = location.hash.slice(1).split("&")[0]!;
  useEffect(forceStates, []);
  return (
    <Kit theme={theme}>
      <main className={css.page}>
        <header className={css.top}><Crumbs>Kit</Crumbs><Segmented label="Theme" options={THEMES} value={theme} onChange={setTheme} /></header>
        {(part in PARTS ? [part as keyof typeof PARTS] : ALL).map((name) => { const Part = PARTS[name]; return <section key={name} data-crop={name}><Part /></section>; })}
      </main>
    </Kit>
  );
}
