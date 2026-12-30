/**
 * An app may keep one line in ten and still have each of its requests counted: for the others it sends a short record, with
 * `vigie.counted`. It is in the same table, so every figure has it. Whatever shows or counts lines asks for these.
 */
export const COUNTED = "vigie.counted";
export const IS_LINE = "NOT Counted";
/** For an agent, of a trace or a run that has such a record. */
export const UNKEPT = "Its line was not kept: the app keeps only some of them. It is counted like the others.";
