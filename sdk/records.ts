/** The events of an app that has a framework of ours, as they leave: a second's worth in one request, and kept while Vigie is away. */
import { hostname } from "node:os";
import { drain, isRefusal } from "./drain.ts";
import { lastWords, newest } from "./last-words.ts";
import { stacksInOwnFiles } from "./files.ts";
import { after, atEnd, enough } from "./leaving.ts";
import { quietly } from "./quietly.ts";
import { unseen } from "./unseen.ts";
import { refused, say } from "./say.ts";

const EVERY = 1_000;
const AT_ONCE = 1_000;
/** Kept while Vigie is away. The oldest are given up first. */
const MOST = 5_000;
const MOST_TEXT = 8_000_000;
/** Of one alone, or a single request that prints a file into its error would take the place of all the others. */
const [MOST_OF_ONE, LONGEST_TEXT] = [1_000_000, 20_000];
/** A Vigie that restarts is away for a minute at most. */
const [FIRST_WAIT, LONGEST_WAIT] = [1_000, 30_000];

type Fields = Record<string, unknown>;
/** Written as soon as the work is over: an event that waited as an object of the app would outlive a collection or two, and cost it more memory than all the rest of this. */
type Waiting = { resource: string; text: string };
export type RecordsTo = { url: string; key?: string; service: string; release?: string };
export type Records = { keep(event: Fields): void; /** Sends what waits, now. */ flush(): Promise<void> };

// ── One event ───────────────────────────────────────────────────────────────────────────────────────────────────────

const textOf = (value: unknown) => (typeof value === "string" ? value : "");
const requestOf = ({ method, path, status }: Fields) => [textOf(method), textOf(path), typeof status === "number" ? `(${status})` : ""].filter(Boolean).join(" ");
/** The line a person reads in a list: what the app says itself, else "GET /orders (200)" or "label.print failed (TIMEOUT)". */
export function summaryOf(event: Fields): string {
  if (textOf(event.message).trim()) return event.message as string;
  const { kind } = (event.task ?? {}) as Fields;
  const { code } = (event.taskOutcome ?? {}) as Fields;
  if (typeof kind === "string") return [kind, textOf(event.outcome), typeof code === "string" ? `(${code})` : ""].filter(Boolean).join(" ");
  return requestOf(event) || textOf(event.operation) || String(event.service ?? "");
}

const SEVERITY: Record<string, number> = { trace: 1, debug: 5, info: 9, warn: 13, error: 17, fatal: 21 };
/** Said once for all those that leave together, or beside the fields. */
const BESIDE = new Set(["timestamp", "level", "service", "environment", "version", "commitHash", "region"]);
const isId = (value: unknown, length: number) => typeof value === "string" && value.length === length && /^[\da-f]+$/i.test(value) && !/^0+$/.test(value);
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
const KINDS = ["string", "number", "boolean"];
/** A list of one kind of values is a list there. What else has no word in OTLP is a text of JSON. */
function valueOf(value: unknown): string {
  if (typeof value === "string") return `{"stringValue":${JSON.stringify(value)}}`;
  if (typeof value === "boolean") return `{"boolValue":${value}}`;
  if (typeof value === "number") return Number.isSafeInteger(value) ? `{"intValue":"${value}"}` : Number.isFinite(value) ? `{"doubleValue":${value}}` : `{"stringValue":"${value}"}`;
  if (Array.isArray(value) && value.length && KINDS.includes(typeof value[0]) && value.every((one) => typeof one === typeof value[0])) return `{"arrayValue":{"values":[${value.map(valueOf).join()}]}}`;
  const text = JSON.stringify(stacksInOwnFiles(value));
  return text === undefined ? "{}" : `{"stringValue":${JSON.stringify(text)}}`;
}
/** As the text it leaves as, and not from an object of it: there is one of these for each request that an app answers. */
function flat(fields: Fields, under = "", all: string[] = []): string[] {
  for (const name of Object.keys(fields)) {
    let value = fields[name];
    if (value === undefined || value === null || (!under && BESIDE.has(name))) continue;
    if (typeof value === "string" && /stack(?:trace)?$/.test(name)) value = stacksInOwnFiles({ [name]: value })[name];
    if (isFields(value)) flat(value, `${under}${name}.`, all);
    else all.push(`{"key":${JSON.stringify(under + name)},"value":${valueOf(value)}}`);
  }
  return all;
}
function recordOf(event: Fields): string {
  const { traceId, spanId, ...fields } = event;
  const [hasTrace, hasSpan] = [isId(traceId, 32), isId(spanId, 16)];
  // What only looks like an id says so.
  if (!hasTrace) fields.traceId = traceId;
  if (!hasSpan) fields.spanId = spanId;
  const level = textOf(event.level) || "info";
  // Joined and not added: what is added keeps each of its pieces for as long as it waits.
  return [
    `{"timeUnixNano":"${Date.parse(String(event.timestamp))}000000","severityNumber":${SEVERITY[level] ?? 9},"severityText":${JSON.stringify(level.toUpperCase())},"body":{"stringValue":${JSON.stringify(requestOf(event) || summaryOf(event))}},"attributes":[`,
    flat(fields).join(),
    `]${hasTrace ? `,"traceId":"${traceId}"` : ""}${hasSpan ? `,"spanId":"${spanId}"` : ""}}`,
  ].join("");
}

/** Its long texts are cut, and say so. What is left of it is what a person reads. */
function shortened(value: unknown): unknown {
  if (typeof value === "string") return value.length > LONGEST_TEXT ? `${value.slice(0, LONGEST_TEXT)}… (${value.length} characters)` : value;
  if (isFields(value)) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, shortened(one)]));
  if (typeof value !== "object" || value === null) return value;
  return shortened(JSON.stringify(value));
}

// ── All of them ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** `OTEL_RESOURCE_ATTRIBUTES`, which says more of the process: `cloud.region=eu,team=orders`. */
function ofTheHost(list = process.env.OTEL_RESOURCE_ATTRIBUTES ?? ""): Fields {
  const read = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  return Object.fromEntries(list.split(",").flatMap((pair) => {
    const at = pair.indexOf("=");
    const [name, value] = [pair.slice(0, Math.max(0, at)).trim(), read(pair.slice(at + 1).trim())];
    return name && value ? [[name, value]] : [];
  }));
}
const listed = (all: Fields) => Object.entries(all).flatMap(([key, value]) => (value === undefined || value === "" ? [] : [{ key, value: typeof value === "number" ? { intValue: String(value) } : { stringValue: String(value) } }]));
/** Those of one app leave together. An event may say another service or release than the others. */
const OF_THE_APP = ["service", "environment", "version", "region", "commitHash"];

export function recordsTo({ url, key, service, release }: RecordsTo): Records {
  const address = `${url.replace(/\/$/, "")}/otlp/v1/logs`;
  const headers = { "content-type": "application/json", ...(key && { authorization: `Bearer ${key}` }) };
  const waiting: Waiting[] = [];
  const size = { now: AT_ONCE, most: AT_ONCE };
  let [lost, wait, asked, held] = [0, FIRST_WAIT, 0, 0];
  let timer: unknown;
  let last: { one: Fields; resource: string } | undefined;

  function resourceOf(event: Fields) {
    if (last && OF_THE_APP.every((name) => last!.one[name] === event[name])) return last.resource;
    const { environment, version, region, commitHash } = event;
    const attributes = listed({ ...ofTheHost(), "service.name": service, "deployment.environment": environment, "service.version": release ?? version, "cloud.region": region, "vcs.commit.id": commitHash, "host.name": hostname(), "process.pid": process.pid });
    last = { one: Object.fromEntries(OF_THE_APP.map((name) => [name, event[name]])), resource: JSON.stringify({ attributes }) };
    return last.resource;
  }
  function write(those: readonly Waiting[]) {
    const apps = new Map<string, string[]>();
    for (const { resource, text } of those) {
      const records = apps.get(resource);
      if (records) records.push(text);
      else apps.set(resource, [text]);
    }
    return `{"resourceLogs":[${[...apps].map(([resource, records]) => `{"resource":${resource},"scopeLogs":[{"scope":{"name":"vigie"},"logRecords":[${records.join()}]}]}`).join()}]}`;
  }
  async function post(body: string) {
    const answer = await unseen(() => fetch(address, { method: "POST", headers, body, redirect: "error", signal: enough(5_000) }));
    await answer.text().catch(() => {});
    asked = Number(answer.headers.get("retry-after")) * 1_000 || 0;
    return answer;
  }
  async function send() {
    asked = 0;
    const stopped = await drain(waiting, { url, write, post, size });
    held = waiting.reduce((sum, { text }) => sum + text.length, 0);
    if (stopped === undefined) {
      if (lost) say(`${lost} events were lost: Vigie did not answer, or they came faster than they could leave.`);
      [lost, wait] = [0, FIRST_WAIT];
      keepOpen();
      if (waiting.length) later();
      return;
    }
    if (isRefusal(stopped)) refused(url, stopped);
    else say(`Vigie does not answer at ${url}. The last ${MOST} events wait.${stopped ? ` It answered ${stopped}.` : ""}`);
    // Not at the next event that is kept. Half of it by chance: apps that lost Vigie together do not all come back together.
    clearTimeout(timer as never);
    timer = undefined;
    later(Math.min(LONGEST_WAIT, asked || wait * (0.5 + Math.random() / 2)));
    wait = Math.min(LONGEST_WAIT, wait * 2);
  }
  let sending = Promise.resolve();
  const flush = () => (sending = sending.then(send).catch((error: unknown) => void quietly(() => { throw error; })));
  const later = (time = EVERY) => { timer ??= after(() => { timer = undefined; void flush(); }, time); };
  atEnd(flush);
  const keepOpen = lastWords({ url: url.replace(/\/$/, ""), key, path: "/otlp/v1/logs", take: (most) => newest(waiting, write, most) });
  return {
    keep: (event) => void quietly(() => {
      let text = recordOf(event);
      if (text.length > MOST_OF_ONE) text = recordOf(shortened(event) as Fields);
      if (text.length > MOST_OF_ONE) return say(`An event of ${Math.round(text.length / 1_000)} kB was left out: ${summaryOf(event).slice(0, 200)}`);
      waiting.push({ resource: resourceOf(event), text });
      held += text.length;
      while (waiting.length > MOST || (held > MOST_TEXT && waiting.length)) {
        held -= waiting.shift()!.text.length;
        lost++;
      }
      later();
    }),
    flush,
  };
}
