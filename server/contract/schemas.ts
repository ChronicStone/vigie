import { z } from "zod";
import { type ScreenName, SCREENS } from "../../sdk/screens.ts";
import { projectPermissions } from "../access/permissions.ts";
import { closest, suggest } from "./suggest.ts";

/** An object that refuses a key it does not know, and says which one was meant. */
export const strict = <S extends z.core.$ZodShape>(shape: S) =>
  z.strictObject(shape, { error: (issue) => (issue.code === "unrecognized_keys" ? `"${issue.keys[0]}" is not known here. ${suggest(String(issue.keys[0]), Object.keys(shape)) ?? ""}`.trim() : undefined) });

/** One of a few words. */
export const word = <const W extends string>(words: readonly W[]) => z.enum(words, { error: ({ input }) => (typeof input === "string" ? `"${input}" is not one of them. ${suggest(input, words)}` : undefined) });

/** One of several objects, told apart by the key each of them must have. */
export const oneOf = <const O extends readonly z.ZodType[]>(keys: readonly string[], options: O) =>
  z.union(options, {
    error: ({ input }) => {
      if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
      const known = Object.keys(input).some((key) => keys.includes(key));
      const meant = Object.keys(input).find((key) => closest(key, keys)) ?? Object.keys(input)[0];
      return known ? undefined : meant ? `"${meant}" is not known here. ${suggest(meant, keys)}` : `Something is missing. ${suggest("", keys)}`;
    },
  });

export const duration = z
  .templateLiteral([z.number(), z.enum(["ms", "s", "m", "h", "d"])], { error: 'Not a duration. Write "30s", "15m", "48h" or "7d".' })
  .refine((text) => Number.parseFloat(text) > 0, "A duration is longer than zero.");
/** An id is typed by people, shown in addresses and used by plugins with their own name in front. */
export const id = z.string().regex(/^[a-z][\w.-]*(?:[/:][\w.-]+)*$/i, 'An id starts with a letter, and holds letters, digits, ".", "-" and "_".');
const fieldName = z.string().regex(/^[a-z]\w*(?:\.[a-z]\w*)*$/i, "A field name starts with a letter, and holds letters, digits and _.");
/** What a thing is called everywhere: its kind, then the name it has in the app, which may be an address or the words on a button. */
export const key = z.string().max(500).regex(/^(?:all|event|span|metric|gauge|counter|histogram|job|route|page|click|call|flow|address):.+$/, 'Write the kind, then the name: "job:SendInvoice".');
export const text = z.string().min(1, "This cannot be empty.");
export const plain = z.union([z.string(), z.number(), z.boolean()]);
export const code = strict({ code: z.literal(true) });
export const permission = word(projectPermissions);
/** Where a value is found, on the screen of one thing. */
const ref = strict({ ref: text });

// ── Signals ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const kept = { attribute: text, or: z.array(text).optional(), title: z.string().optional(), personal: z.literal(true).optional() };
export const fieldJson = z.discriminatedUnion("kind", [
  strict({ kind: z.literal("text"), ...kept }),
  strict({ kind: z.literal("id"), ...kept }),
  strict({ kind: z.literal("flag"), ...kept }),
  strict({ kind: z.literal("time"), ...kept }),
  strict({ kind: z.literal("duration"), ...kept }),
  strict({ kind: z.literal("number"), ...kept, unit: z.string().optional() }),
  strict({ kind: z.literal("money"), ...kept, currency: text, currencies: z.array(text).optional() }),
  strict({ kind: z.literal("reading"), ...kept, unit: z.string().optional() }),
  strict({ kind: z.literal("choice"), ...kept, values: z.array(z.string()).min(1, "A choice needs at least one value.") }),
  strict({ kind: z.literal("secret"), attribute: text }),
]);
const fields = z.record(fieldName, fieldJson);

const limit = z.union([z.number(), duration, ref]);
const match = oneOf(["ref", "not", "startsWith", "contains", "missing", "above", "below", "atLeast", "atMost"], [
  plain,
  ref,
  z.array(plain),
  strict({ not: z.union([plain, z.array(plain)]) }),
  strict({ startsWith: z.string() }),
  strict({ contains: z.string() }),
  strict({ missing: z.boolean() }),
  strict({ above: limit.optional(), below: limit.optional(), atLeast: limit.optional(), atMost: limit.optional() }).refine((range) => Object.values(range).some((bound) => bound !== undefined), 'Say "above", "below", "atLeast" or "atMost".'),
]);
/** What a metric was sent with has no definition: it is named as it came, after an @. */
const asked = z.union([z.string().regex(/^@[\w.:/-]{1,200}$/), fieldName], "A field name starts with a letter, and holds letters, digits and _. What a metric was sent with starts with @.");
export const filterJson = z.record(asked, match);
export const badJson = match;

export const sqlJson = strict({
  get $sql() {
    return strict({ texts: z.array(z.string()), holes: z.array(oneOf(["field", "value", "from"], [strict({ field: fieldName }), strict({ value: z.union([plain, ref]) }), selectionJson])) }).refine((sql) => sql.texts.length === sql.holes.length + 1, "SQL needs one more text than it has holes.");
  },
});
export const selectionJson = strict({
  from: z.union([key, id], { error: ({ input }) => (typeof input === "string" ? 'Name what it is on, such as "all:requests" or "job:SendInvoice".' : undefined) }),
  get where() {
    return z.array(z.union([sqlJson, filterJson])).optional();
  },
});
export const signalJson = strict({ ...selectionJson.shape, fields, title: z.string().optional(), counts: z.string().nullable().optional() });

const deadline = oneOf(["by"], [duration, strict({ by: fieldName, default: duration, is: z.record(z.string(), duration) })]);
const step = strict({ name: fieldName, title: z.string().optional(), on: selectionJson, within: deadline.optional(), when: filterJson.optional(), optional: z.boolean().optional(), beside: z.boolean().optional() });
export const flowJson = strict({ by: fieldName, start: selectionJson, steps: z.array(step).min(1, "A flow needs at least one step."), title: z.string().optional(), jobs: strict({ entity: id, first: strict({ name: fieldName, title: z.string().optional(), within: duration.optional() }) }).optional() });

// ── Questions ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const measureJson = oneOf(["uniq", "sum", "avg", "min", "max", "p50", "p75", "p95", "p99", "share"], [
  z.literal("count"),
  strict({ uniq: fieldName }),
  strict({ sum: fieldName }),
  strict({ avg: fieldName }),
  strict({ min: fieldName }),
  strict({ max: fieldName }),
  strict({ p50: fieldName }),
  strict({ p75: fieldName }),
  strict({ p95: fieldName }),
  strict({ p99: fieldName }),
  strict({ share: filterJson }),
]);
export const whole = z.int().positive();
/** The second half of a metric from two others. It has no second half of its own. */
export const otherJson = strict({ ...selectionJson.shape, measure: measureJson });
/** What cannot be said of a metric from two others, whoever writes it. Undefined: it is fine. */
export function wrongTwo({ dividedBy, percent, minus, per }: { dividedBy?: unknown; percent?: unknown; minus?: unknown; per?: unknown }): string | undefined {
  if (dividedBy && minus) return "A metric is made from two others, not three: `dividedBy` or `minus`.";
  if (percent && !dividedBy) return "`percent` is for one metric divided by another.";
  if (per && (dividedBy || minus)) return "`per` measures inside each request or run, and two metrics are not of the same one.";
  return undefined;
}
export const isTwo = [(ask: Parameters<typeof wrongTwo>[0]) => !wrongTwo(ask), { error: ({ input }: { input?: unknown }) => wrongTwo(input as Parameters<typeof wrongTwo>[0]) }] as const;
export const askJson = strict({ ...selectionJson.shape, measure: measureJson, dividedBy: otherJson.optional(), percent: z.literal(true).optional(), minus: otherJson.optional(), by: z.array(fieldName).optional(), over: z.union([z.literal("auto"), duration]).optional(), last: duration.optional(), per: word(["request", "task"]).optional(), top: whole.max(1000).optional() }).refine(...isTwo);
export const listJson = strict({ ...selectionJson.shape, rows: z.array(fieldName).min(1, "Name the fields to show."), limit: whole.max(10_000).optional(), last: duration.optional() });
export const queryJson = oneOf(["$sql", "measure", "rows"], [sqlJson, askJson, listJson]);

// ── Definitions ──────────────────────────────────────────────────────────────────────────────────────────────────────

const panel = strict({ ask: queryJson, as: word(["number", "meter", "bars", "pie", "table", "lines", "area", "heatmap", "events", "cards"]).optional(), title: z.string().optional(), note: z.string().optional(), span: whole.max(12).optional(), get each() { return z.array(block).optional(); } });
const row = strict({
  get row() {
    return z.array(block);
  },
});
const group = strict({
  group: text,
  get items() {
    return z.array(block);
  },
});
/** A sentence, cut at the values that are filled in later. */
export const said = z.array(z.union([z.string(), ref]));
const fact = oneOf(["ref", "kind"], [ref, said, fieldJson.refine((field) => field.kind !== "secret", "A secret is never shown.") as unknown as z.ZodType<Exclude<z.output<typeof fieldJson>, { kind: "secret" }>>]);
export const facts = z.record(text, fact);
const given = z.record(fieldName, oneOf(["ref", "value", "ask"], [ref, strict({ value: z.unknown() }), strict({ ask: queryJson })]));
export const blockJson = oneOf(["ask", "events", "flow", "row", "group", "facts", "link", "action", "entity", "dashboard", "component", "built", "rest"], [
  panel,
  strict({ events: selectionJson }),
  strict({ flow: id }),
  row,
  group,
  strict({ facts, title: z.string().optional() }),
  strict({ link: text, to: said }),
  strict({ action: id, with: given.optional() }),
  strict({ entity: id, id: said.optional() }),
  strict({ dashboard: id }),
  strict({ component: text, props: given }),
  strict({ built: text }),
  strict({ rest: z.array(text) }),
]);
const block = blockJson;
export const dashboardJson = strict({ show: z.array(block), title: z.string().optional(), group: z.string().optional(), period: word(["15m", "1h", "6h", "24h", "7d", "30d"]).optional(), needs: permission.optional() });

export const enough = whole.optional();
const condition = oneOf(["above", "below", "unusual", "keep"], [
  strict({ above: z.number(), within: duration, atLeast: enough }),
  strict({ below: z.number(), within: duration, atLeast: enough }),
  strict({ unusual: word(["a little", "clearly", "very"]), within: duration }),
  strict({ keep: z.number().min(0).max(100, "A share is at most 100."), over: duration }),
]);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Write a time as "22:30".');
const isTimezone = (name: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: name }));
  } catch {
    return false;
  }
};
export const timezone = z.string().refine(isTimezone, 'Not a timezone. Write "Europe/Paris" or "UTC".');
export const quietJson = strict({ from: clock, to: clock, timezone: timezone.optional() });
export const monitorJson = strict({
  watch: askJson.refine((ask) => ask.over === undefined, "An alert compares one value. Remove `over`: `within` already says how far to look."),
  when: condition,
  for: duration.optional(),
  notify: z.array(text).optional(),
  quiet: quietJson.optional(),
  title: z.string().optional(),
  say: z.string().optional(),
});

const weekday = word(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
export const clockJson = oneOf(["every", "at"], [strict({ every: duration }), strict({ at: clock, timezone: timezone.optional(), on: z.array(weekday).min(1).optional(), monthDay: z.number().int().min(1).max(31).optional() }).refine(({ on, monthDay }) => !on || !monthDay, "Say days of the week or a day of the month, not both.")]);
export const scheduleJson = strict({
  runs: selectionJson,
  clock: clockJson,
  late: duration,
  notify: z.array(text).optional(),
  title: z.string().optional(),
});

/** Whoever may only read may not press a button: it changes something. */
export const changing = permission.refine((right) => /:(write|act|manage)$/.test(right), 'This right only lets someone read. A button changes something, so ask for one such as "tasks:act" or "issues:write".');
export const actionJson = strict({ does: oneOf(["post", "code"], [strict({ post: z.string() }), code]), needs: changing, with: fields.optional(), ask: fields.optional(), optional: z.array(text).optional(), confirm: z.string().optional(), title: z.string().optional() });
export const probeJson = strict({ url: z.url("Write the full address, with https://."), every: duration, title: z.string().optional(), expect: strict({ status: z.int().optional(), body: z.string().optional(), within: duration.optional(), certificate: z.int().positive().optional() }).optional() });

// ── What is known of your code ───────────────────────────────────────────────────────────────────────────────────────

export const channels = z.array(text);
export const problem = z.union([z.literal(false), strict({ after: whole })]);
const knownJson = strict({
  owner: text.optional(),
  notify: channels.optional(),
  problem: problem.optional(),
  within: duration.optional(),
  says: said.optional(),
  columns: facts.optional(),
  why: said.optional(),
  fix: said.optional(),
  show: z.array(block).optional(),
});
export const entityJson = strict({
  ids: z.array(z.union([text, strict({ in: text, as: text.regex(/^[^*]*\*[^*]*$/, "Write * where the id is, such as \"order:*\".").optional(), when: z.record(text, text).refine((when) => Object.keys(when).length > 0, "Name what it must say, or leave it out.").optional() })])).min(1, "Name at least one attribute that holds its id."),
  title: z.string().optional(),
  name: said.optional(),
  facts: facts.optional(),
  personal: z.array(text).optional(),
  link: said.optional(),
  load: code.optional(),
  show: z.array(block).optional(),
});
export const screensJson = z.record(text, z.array(block)).superRefine((shown, { addIssue }) => {
  for (const name of Object.keys(shown)) if (!(name in SCREENS)) addIssue({ code: "custom", path: [name], message: `"${name}" is not a screen. ${suggest(name, Object.keys(SCREENS) as ScreenName[]) ?? ""}`.trim(), input: name });
});

// ── The project, and the manifest that holds everything ──────────────────────────────────────────────────────────────

export const projectJson = strict({
  id,
  names: z.record(text, z.string()).optional(),
  redact: strict({ attributes: z.array(text).optional(), paths: z.array(text).optional(), patterns: z.array(strict({ source: text, flags: z.string() })).optional() }).optional(),
  notify: z.record(text, oneOf(["slack", "email", "webhook"], [strict({ slack: text }), strict({ email: text }), strict({ webhook: text })])).optional(),
  app: z.record(text, z.url("Write the full address, with https://.")).optional(),
  status: strict({ title: text, public: z.boolean().optional(), show: z.array(strict({ name: text, from: oneOf(["monitor", "probe"], [strict({ monitor: id }), strict({ probe: id })]) })) }).optional(),
});

export const manifestJson = strict({
  format: z.literal(1),
  signals: z.record(id, signalJson),
  flows: z.record(id, flowJson),
  entities: z.record(id, entityJson),
  probes: z.record(id, probeJson),
  dashboards: z.record(id, dashboardJson),
  monitors: z.record(id, monitorJson),
  schedules: z.record(id, scheduleJson),
  actions: z.record(id, actionJson),
  jobs: z.record(text, knownJson),
  routes: z.record(text, knownJson),
  errors: z.record(text, knownJson),
  screens: screensJson,
  components: z.record(text, strict({ script: text })),
  project: projectJson.optional(),
});
