import { ownNames } from "../lib/own-names.ts";
/** Fields with their own column read far faster than the attribute map. */
export const HOT: Record<string, string> = ownNames({
  level: "SeverityText", service: "ServiceName", "service.name": "ServiceName", version: "ServiceVersion", host: "InstanceId", kind: "Kind", operation: "Operation", outcome: "Outcome", status: "Status", method: "Method",
  "route.pattern": "Route", route: "Route", durationMs: "DurationMs", duration: "DurationMs", "db.queries": "DbQueries", "task.kind": "TaskKind", "task.id": "TaskId", "user.id": "UserId", "workspace.accountId": "AccountId", traceId: "TraceId", "trace.id": "TraceId", message: "Body",
  trace: "TraceId",
});

export type LogOp = "is" | "not" | "contains" | "not_contains" | "starts" | "gt" | "gte" | "lt" | "lte" | "exists" | "missing";
export type Filter = { field: string; op: LogOp; values: string[] };

/** What Vigie calls the kinds it knows. Any other kind has the name its app gave it: `kind:ssr.render`. */
export const KINDS: readonly string[] = ["request", "task", "operation", "log"];

/** What a level stands for: an error that stopped the process is an error. */
export const levelsOf = (level: string | undefined) => (!level || level === "all" ? [] : level.split(",").flatMap((one) => (one === "error" ? ["error", "fatal"] : [one])));

/** In quotes a value has spaces, and its own quotes after a backslash: `query:"select \"id\""`. */
const plain = (value: string) => (/^".*"$/s.test(value) && value.length > 1 ? value.slice(1, -1).replaceAll('\\"', '"') : value.replaceAll('"', ""));

/** Reads the search bar: text, `status>=500`, `path^/v1`, `service.name!=worker`, `user.id:abc`, `apiKey.id:*` for any value and `apiKey.id!=*` for none. A name with anything else in it is in quotes: `"cart/lines":3`. */
export function parseSearch(text: string) {
  const filters: Filter[] = [];
  const free: string[] = [];
  const OPS: Record<string, LogOp> = { ">=": "gte", "<=": "lte", ">": "gt", "<": "lt", "!=": "not", "=": "is", ":": "is", "^": "starts", "~": "contains", "!~": "not_contains" };
  for (const token of text.match(/(?:[^\s"]+|"(?:\\"|[^"])*")+/g) ?? []) {
    const match = token.match(/^([\p{L}\p{N}_.\-@$]+|"(?:\\"|[^"])+")(>=|<=|!=|!~|=|:|>|<|\^|~)(.+)$/su);
    // An address is not a field called https.
    if (!match || /^https?:\/\//.test(token)) {
      free.push(plain(token));
      continue;
    }
    const [op, field] = [OPS[match[2]!]!, plain(match[1]!)];
    const any = match[3] === "*" && { is: "exists" as const, not: "missing" as const }[op as string];
    filters.push(any ? { field, op: any, values: [] } : { field, op, values: [plain(match[3]!)] });
  }
  return { filters, text: free.join(" ") };
}

/** Every way to read `cart.lines.sku` as a list and what is asked of each thing in it. The field may be the list itself, such as `tags`. */
export const cuts = (field: string) => field.split(".").map((_, i, parts) => ({ list: parts.slice(0, parts.length - i).join("."), path: parts.slice(parts.length - i) }));
