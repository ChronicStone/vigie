import type { AlertWhen } from "../../sdk/v1.ts";
import { worded } from "../lib/search-words.ts";

type Lines = Extract<AlertWhen, { source: "log-count" }>;
/** Which lines an alert counts, as the logs page would search them: `reason=RATE_LIMITED refused`. */
export const asksOf = ({ where, search }: Pick<Lines, "where" | "search">) => [...Object.entries(where).map(([field, value]) => `${field}=${worded(value)}`), search?.trim()].filter(Boolean).join(" ");
