/** The door for a logger that prints nothing here: what it gives is a line, or more on the event of the request that it is of. */
import { tell } from "#following";

/** Any of these, by the names that loggers use: `msg` for `message`, `severity` for `level`, `err` for `error`. What has another name is a field. */
export type LogRecord = { level?: string | number; message?: unknown; fields?: object; error?: unknown; logger?: string; time?: number | string | Date } | { event: object } | object;
/** It takes nothing of `this`, so it can be given as it is: `initLogger({ drain: vigie.drain })`. It never fails, and nobody has to wait for it. */
export const drain = (record: LogRecord | readonly LogRecord[]): void => tell?.(record);
