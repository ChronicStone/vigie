import { type Kind, type ValueWords, type Words } from "../words.ts";

/** How anything is said to people. What nobody wrote is made from the name. */
export type { Good, Icon, Kept as KeptJson, Kind, Words as WordsJson } from "../words.ts";

/** What is known of one field. */
export type MeaningJson = Words & {
  /** Left out when its schema does not say, such as a date: read as `text`. */
  kind?: Kind;
  /** "EUR", "tokens", "°C". */
  unit?: string;
  /** Of a `choice`, in the order they were written. Of `money` in several currencies, the currencies. */
  values?: readonly (string | number | boolean | null)[];
  /** What people call each value. */
  words?: Readonly<Record<string, string | ValueWords>>;
  /** Shown only to people who may see personal data. Others see an alias. */
  personal?: true;
  /** The name it had before. What was sent under that name is this field. */
  was?: string;
};
export type MeaningsJson = Readonly<Record<string, MeaningJson>>;
