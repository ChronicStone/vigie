import { type Good, type Icon } from "./words.ts";

/**
 * One line of a picker, as the server answers it: `GET /api/things`. Everything is worked out already. A page never makes a
 * label from a name, never picks an icon and never decides what may be red, and what an agent reads is written from the same.
 */
export type Thing = {
  /** `is` and `id` together: "event:checkout.paid". It is the `from` of a question, and what a block or an alert keeps. It never changes, whatever the label says. */
  key: string;
  is: ThingKind;
  id: string;
  /** Stands alone: above a block, in a legend. Never empty. */
  label: string;
  icon: Icon;
  /** One line. `null` when nobody wrote it: nothing is shown in its place. */
  description: string | null;
  /** For the number of them. `null`: a rise and a fall look the same. */
  good: Good | null;
  owner: string | null;
  /** The heading it is under. */
  group: { id: string; label: string };
  /** "vigie": collected with nothing written. "yours": somebody defined it. */
  from: "vigie" | "yours";
  /** The file that defines it. */
  at: string | null;
  /** In the order they were written, then what Vigie adds. */
  fields: ThingField[];
  /** Where each word comes from. A person may change on the screen those that are not "code". */
  said: { label: Source; description: Source | null };
};
/** `all`: every one of a kind that Vigie records by itself, such as "all:requests". */
export type ThingKind = "all" | "event" | "span" | "gauge" | "counter" | "histogram" | "job" | "route" | "page" | "click" | "call" | "flow" | "address";
export type ThingField = {
  id: string;
  label: string;
  description: string | null;
  kind: "text" | "choice" | "flag" | "money" | "ms" | "bytes" | "percent" | "count" | "measure";
  /** "EUR", "tokens", "°C". `null` when its kind says enough. */
  unit: string | null;
  /** "sum" may be added up, "spread" has an average and percentiles but no sum, "split" cuts into lines. */
  use: "sum" | "spread" | "split";
  good: Good | null;
  personal: boolean;
  /** Only when there are few and they are known. */
  values: ThingValue[] | null;
};
export type ThingValue = {
  id: string;
  label: string;
  description: string | null;
  /** "down": more of it is worse, such as "refused". */
  good: Good | null;
  /** 1 to 8, given once and kept: a value has one colour on every screen, for ever. */
  shade: number;
};
/** Written in the code; by a person on the screen; read from the schema library, or from the comment above it; or made from the name. */
export type Source = "code" | "screen" | "schema" | "comment" | "name" | "vigie";
