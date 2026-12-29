import css from "./trail.module.css";

export interface TrailPart {
  /** In ms. */
  took: number;
  /** `bad`: something broke there. `end`: it is where one wanted them to come. */
  is?: "bad" | "end";
}

/** What someone did, one after the other, on one scale of time for a whole list: two blues in turn, red where it broke, the light one where it ended. `whole`: how long fills the row. Longer than that fills it too, and a glance is still seen. */
export function Trail({ parts, more = 0, whole, says }: { parts: readonly TrailPart[]; /** Those that are not in `parts`. */ more?: number; whole: number; /** The same in words. */ says: string }) {
  const took = parts.reduce((sum, part) => sum + part.took, 0);
  return (
    <span className={css.trail} role="img" aria-label={says} title={says}>
      <span style={{ width: `${Math.min(1, took / whole) * 100}%` }}>{parts.map((part, i) => <i key={i} data-is={part.is ?? (i % 2 ? undefined : "even")} style={{ flexGrow: Math.max(1, part.took) }} />)}</span>
      {more > 0 && <small>{`+${more}`}</small>}
    </span>
  );
}
