/** The columns say 0 for a line that never told how long it took. Read them with these: what is not known enters no average, no median and no chart, and a screen shows it as such. One that says 0 itself is counted. */
export const TIMED = "(DurationMs != 0 OR mapContains(LogAttributes, 'durationMs') OR mapContains(LogAttributes, 'duration'))";
export const TOOK = `if(${TIMED}, DurationMs, NULL)`;
/** The same of one line that is read already. */
export const isTimed = (fields: Readonly<Record<string, string>>) => (fields.durationMs ?? fields.duration) !== undefined;
/** The last of a group, though it is not known: `argMax` alone would pass over it, and give the one before. */
export const LAST_TOOK = `argMax(tuple(${TOOK}), Timestamp).1`;
/** How long it waited, when somebody said it. */
export const WAITED = "toFloat64OrNull(LogAttributes['task.waitMs'])";
