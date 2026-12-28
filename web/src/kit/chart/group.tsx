import { createContext, use, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "../button.tsx";
import { Clock } from "./clock.ts";
import type { Span } from "./scale.ts";
import type { Tone } from "./chart.tsx";

/** Something that happened at one moment, on every chart: a release, a worker that stops answering. `says`: what to read of it, after its name. */
export interface ChartEvent { at: number; label: string; says?: string; tone?: Tone }
export const sayEvent = ({ label, says }: ChartEvent) => (says ? `${label} ${says}` : label);

interface Group {
  clock: Clock;
  /** What was asked, whatever part of it is being read. */
  period: Span;
  guessed: boolean;
  events: readonly ChartEvent[];
  now?: number;
  zoomed: boolean;
  zoom: (span: Span | null) => void;
}
const Context = createContext<Group | null>(null);

export function useChartGroup() {
  const group = use(Context);
  if (!group) throw new Error("A <Chart> needs a <ChartGroup> around it: the group holds the period and the cursor.");
  return group;
}

export interface ChartGroupProps {
  /** The period the reader picked. A zoom narrows it until it is reset or another length is picked. */
  period: Span;
  /** While it waits: how far back it goes comes with the answer, so its days are dots and only Now is said. */
  guessed?: boolean;
  /** Most important last, like they happened. */
  events?: readonly ChartEvent[];
  /** Set while the page is live: the right edge then says Now. */
  now?: number;
  /** To load finer data for the part being read. null when the zoom is reset. */
  onZoom?: (span: Span | null) => void;
  children: ReactNode;
}

const NONE: readonly ChartEvent[] = [];

/** Every chart inside shares one period, one cursor and one zoom. */
export function ChartGroup({ period, guessed = false, events = NONE, now, onZoom, children }: ChartGroupProps) {
  const [from, to] = period;
  const [zoom, setZoom] = useState<{ span: Span; length: number } | null>(null);
  const [clock] = useState(() => new Clock(period));
  // A live period slides every few seconds and keeps the zoom. Another length is another question.
  const span = zoom?.length === to - from ? zoom.span : null;
  const [start, end] = span ?? period;
  useEffect(() => clock.go([start, end]), [clock, start, end]);
  useEffect(() => () => clock.stop(), [clock]);
  const group = useMemo<Group>(
    () => ({
      clock, events, now,
      period: [from, to],
      guessed,
      zoomed: span !== null,
      zoom: (next) => {
        setZoom(next && { span: next, length: to - from });
        onZoom?.(next);
      },
    }),
    [clock, events, now, span, from, to, guessed, onZoom],
  );
  return <Context value={group}>{children}</Context>;
}

/** The way back from a zoom. Nothing is drawn while there is none. */
export function ResetZoom() {
  const { zoomed, zoom } = useChartGroup();
  return zoomed ? <Button kind="quiet" icon="zoom" onClick={() => zoom(null)}>Reset zoom</Button> : null;
}

const nobody = () => () => {};
/** The moment being read on any chart of the page, or null. Outside a <ChartGroup> nothing is ever read. */
export function useCursor() {
  const clock = use(Context)?.clock;
  return useSyncExternalStore(clock?.onCursor ?? nobody, () => clock?.cursor?.at ?? null, () => null);
}
