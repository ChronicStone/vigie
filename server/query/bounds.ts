import { type ManifestJson } from "../../sdk/json/index.ts";
import { type AboutSomeone } from "../access/personal.ts";
import { type Reading } from "../access/reading.ts";
import { type Understood } from "../definitions/understood.ts";
import { type Reader } from "./read.ts";
import { type Period } from "./time.ts";

/** `around`: what the contexts of the app add to all that Vigie records of it. `journeys`: its flows and its funnels, by key. `old`: the names of V1. */
export type Vocabulary = Pick<ManifestJson, "signals" | "flows"> & Partial<Pick<Understood, "around" | "journeys" | "old">>;

/** Turns an identity into a name that is always the same and says nothing: "person-4f2a". */
export type Alias = (value: string, about?: AboutSomeone) => string;

/**
 * Everything that limits a question. All of it but the store is required, so a limit that was forgotten does not compile.
 * SQL written by hand reads any column, so it is only for those who may see who people are.
 */
export type Bounds = {
  /** What names mean. */
  vocabulary: Vocabulary;
  environment: string;
  time: Period & {
    /** When the question is asked. It says how long a thing has been waiting, and which moment is not over. */
    now: number;
    /** What a flow follows counts from this moment on when it was still under way in the period. Without it, only what began in the period does. */
    since?: number;
  };
  /** What the asker may read. Every statement of the question runs within it. */
  reads: Reading;
  sees: { people: "shown"; sql: boolean } | { people: Alias; sql: false };
  /** What goes wrong is kept, and read by people who did not ask: the error of an alert. It never holds what was recorded. */
  kept?: true;
  /** Vigie heard all along in this period, so nothing at all is a zero too. Without it, a source that said nothing may not have been heard. */
  heard?: true;
  /** How the store is read. Vigie's ClickHouse, unless a test says otherwise. */
  read?: Reader;
};
