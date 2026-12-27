import { STATUS_CODES } from "node:http";
import { type Masking, redactValue } from "../lib/redact.ts";

/** Says that Vigie found the cause of this line, and in which field. Without it, `why` is the app's own word. */
export const FOUND = "vigie.why";

type Fields = Record<string, string>;
const MOST_CHARS = 300;
const MOST_FIELDS = 3;

/** The first line of a text, short enough for a list. */
const said = (text: string | undefined) => {
  const line = text?.split("\n").find((one) => one.trim())?.trim() ?? "";
  return line.length > MOST_CHARS ? `${line.slice(0, MOST_CHARS - 1)}…` : line;
};

/** Where apps and their validators list what they refused: as "email:required, age:min", or as a list of objects or sentences. */
const LISTS = ["invalid", "error.invalid", "error.messages", "error.errors", "error.issues", "error.fields", "validation.errors", "validation.fields"];
const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : Array.isArray(value) ? value.join(".") : "");
function refused(one: unknown): string {
  if (typeof one === "string") return one.trim().replace(/^([\w.[\]$-]+):([\w-]+)$/, "$1 ($2)");
  if (!one || typeof one !== "object") return "";
  const { field, path, property, param, instancePath, rule, code, keyword, message } = one as Record<string, unknown>;
  const name = [field, path, property, param, instancePath].map(text).find(Boolean) ?? "";
  const how = [rule, code, keyword].map(text).find(Boolean) ?? "";
  return name ? (how ? `${name} (${how})` : name) : text(message);
}
function listIn(value: string): unknown[] {
  if (!/^[[{]/.test(value)) return value.split(",");
  try {
    return [JSON.parse(value)].flat();
  } catch {
    // Cut on its way here.
    return [];
  }
}
function refusedIn(fields: Fields): readonly [string, string] | undefined {
  for (const key of LISTS) {
    const value = fields[key]?.trim();
    // A flag, or a count of them, names none.
    if (!value || /^(true|false|\d+)$/.test(value)) continue;
    const names = listIn(value).map(refused).filter(Boolean);
    if (names.length) return [key, `Refused: ${names.slice(0, MOST_FIELDS).join(", ")}${names.length > MOST_FIELDS ? ` and ${names.length - MOST_FIELDS} more` : ""}`];
  }
  return undefined;
}

const statusOf = (status: string | undefined) => (/^[45]\d\d$/.test(status ?? "") ? (status === "499" ? "499 The caller left before the answer" : `${status} ${STATUS_CODES[status!] ?? "Refused"}`) : "");
const BADLY = /^(failed|failure|error|denied|refused|rejected|aborted|timeout|cancell?ed|skipped)$/i;
const TURNED = /^(FAIL|RETRY|SKIP)/i;

/** Fills `why` of a line that did not go well, when the app left it out: from the field it refused, its error, or how it ended. */
export function fillWhy({ SeverityText, LogAttributes: fields }: { SeverityText: string; LogAttributes: Fields }, masking: Masking) {
  if (fields.why) return;
  const status = statusOf(fields.status);
  const bad = SeverityText === "error" || SeverityText === "fatal" || BADLY.test(fields.outcome ?? "") || TURNED.test(fields["taskOutcome.type"] ?? "") || status || fields["error.message"] || fields["exception.message"] || fields["error.why"];
  if (!bad) return;
  // "HTTP_404" is what a package writes when the app gave no reason. The status says it better.
  const reason = status && /^HTTP_\d+$/.test(fields.reason ?? "") ? undefined : fields.reason;
  const all: (readonly [string, string | undefined] | undefined)[] = [
    ["error.why", fields["error.why"]], refusedIn(fields), ["error.message", fields["error.message"]], ["exception.message", fields["exception.message"]], ["taskOutcome.reason", fields["taskOutcome.reason"]], ["reason", reason],
    ["taskOutcome.code", fields["taskOutcome.code"]], ["error.name", fields["error.name"]], ["error.type", fields["error.type"]], ["exception.type", fields["exception.type"]], ["status", status],
  ];
  const found = all.find((one) => one?.[1]?.trim());
  // A line with none of these has said it in its own text.
  if (!found) return;
  fields.why = redactValue("why", said(found[1]), masking);
  fields[FOUND] = found[0];
}

/** The cause as the app wrote it. What Vigie found is already in the error, the answer or the outcome that a page shows. */
export const ownWhy = (fields: Fields) => (fields[FOUND] ? "" : (fields.why ?? ""));

/** A step that failed without a word says what it threw, or the kind of its error. Its status, it has already. */
export function fillMessage(row: { StatusCode: string; StatusMessage: string; SpanAttributes: Fields; EventsName: string[]; EventsAttributes: Fields[] }) {
  if (row.StatusCode !== "Error" || row.StatusMessage) return;
  const thrown = row.EventsAttributes[row.EventsName.lastIndexOf("exception")] ?? {};
  const kind = row.SpanAttributes["error.type"] ?? "";
  row.StatusMessage = [thrown["exception.message"], row.SpanAttributes["error.message"], thrown["exception.type"], /^\d*$/.test(kind) ? "" : kind].map(said).find(Boolean) ?? "";
}
