import type { AlertWhen } from "../../sdk/v1.ts";

type Lines = Extract<AlertWhen, { source: "log-count" }>;
const quoted = (value: string) => (/[\s"]/.test(value) ? JSON.stringify(value) : value);
/** Which lines an alert counts, as the logs page would search them: `reason=RATE_LIMITED refused`. */
export const asksOf = ({ where, search }: Pick<Lines, "where" | "search">) => [...Object.entries(where).map(([field, value]) => `${field}=${quoted(value)}`), search?.trim()].filter(Boolean).join(" ");
