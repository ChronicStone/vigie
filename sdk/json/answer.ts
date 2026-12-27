/**
 * What comes back from a question. Three states that no code can confuse, because the number exists in one of them only.
 * Zero is a measurement: Vigie was hearing from the app, and nothing matched.
 */
export type Answer<D extends Data = Data> = Measured<D> | NoData | Failed;

export type Measured<D extends Data = Data> = { state: "measured"; data: D; cost: Cost };
export type NoData = {
  state: "no data";
  /** "silent": nothing arrived from this source at all. "nothing matched": it did, and there is nothing to average. "not recorded": events matched, without the field. "nothing to divide by": of A / B, there is no B. */
  because: "silent" | "nothing matched" | "not recorded" | "nothing to divide by";
  cost: Cost;
};
export type Failed = { state: "failed"; problem: Problem };

/** What is wrong, where, and what to do about it. */
export type Problem = { at: string; says: string; fix?: string };
export type Cost = { sql: string; ms: number; rowsRead: number };

/** Null is "nothing to measure here", next to groups or moments that do have a value. It is never a zero. */
export type Value = number | null;
export type Labels = Readonly<Record<string, string | null>>;

export type One = { shape: "one"; value: number; /** How many events it was measured on. */ of: number };
export type Groups<L extends Labels = Labels> = { shape: "groups"; groups: { by: L; value: Value; of: number }[]; /** There are others, left out. */ more: boolean };
export type Series<L extends Labels = Labels> = {
  shape: "time";
  /** Milliseconds between two points. */
  step: number;
  series: { by: L; points: { at: number; value: Value; /** This moment is not over: its number will still change. */ open?: true; /** This moment began before the period: it counts only what is inside, so the points add up to the figure beside them. */ cut?: true }[] }[];
  more: boolean;
};
export type Listing<R = Record<string, unknown>> = { shape: "rows"; rows: R[]; more: boolean };
export type Data = One | Groups | Series | Listing;
