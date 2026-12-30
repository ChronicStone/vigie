import { type Icon, type KeptJson, type MeaningJson, type MeaningsJson, type Thing, type ThingField, type ThingKind, type ThingValue } from "../../sdk/json/index.ts";
import { type Met } from "./told.ts";

/** checkout.paid → "Checkout paid", orderId → "Order ID", SendInvoice → "Send invoice". An address is already a name. */
export function spokenName(id: string) {
  if (/^\/|^[A-Z]+ \/|\w\.\w+\.\w+$/.test(id)) return id;
  const words = id.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[\s._:-]+/).filter(Boolean).map((word) => (/^(id|url|sql|api|ip|sms|pdf|csv|vat)$/i.test(word) ? word.toUpperCase() : word.toLowerCase()));
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ICONS: Record<ThingKind, Icon> = { all: "logs", event: "message", span: "traces", gauge: "chart", counter: "chart", histogram: "chart", job: "run", route: "service", page: "browser", click: "browser", call: "provider", flow: "steps", address: "service" };
/** What those that nobody put in a group are listed under. */
const HEADINGS: Record<ThingKind, string> = { all: "Collected by Vigie", event: "Events", span: "Steps", gauge: "Metrics", counter: "Metrics", histogram: "Metrics", job: "Jobs", route: "Routes", page: "Pages", click: "Clicks", call: "Calls", flow: "Flows", address: "Addresses" };
/** Named by the code, an address or a button: that name is the one people know, on every page. Nobody named the others but for Vigie. */
const AS_IT_IS: ReadonlySet<ThingKind> = new Set(["job", "route", "page", "click", "call", "address"]);
const calledBy = (is: ThingKind, id: string) => (AS_IT_IS.has(is) ? id : spokenName(id.replaceAll(".", " ")));
/** A unit says what may be done with it: a percentage of a percentage means nothing, and neither does the sum of two durations nobody waited one after the other. */
const USE = { money: "sum", ms: "spread", bytes: "sum", count: "sum", percent: "spread", measure: "spread", text: "split", choice: "split", flag: "split" } as const;

// ── What Vigie says of what it collects by itself ────────────────────────────────────────────────────────────────────

const own = (id: string, label: string, description: string, kind: ThingField["kind"], more: Partial<ThingField> = {}): ThingField => ({ id, label, description, kind, unit: null, use: USE[kind], good: null, personal: false, values: null, ...more });
const value = (id: string, label: string, shade: number, good: "down" | null = null): ThingValue => ({ id, label, description: null, good, shade });
const DURATION = own("duration", "Duration", "From its start to its end.", "ms", { good: "down" });
const OUTCOME = own("outcome", "Outcome", "How it ended.", "choice", { values: [value("succeeded", "Succeeded", 1), value("failed", "Failed", 2, "down"), value("skipped", "Skipped", 3)] });
const ENDED = own("outcome", "Outcome", "How it ended.", "choice", { values: [value("succeeded", "Succeeded", 1), value("failed", "Failed", 2, "down")] });
const SERVICE = own("service", "Service", "The copy of the app that said it.", "text");
const RELEASE = own("release", "Release", "The version that ran.", "text");
const USER = own("user", "User", "Who was there.", "text", { personal: true });
const AROUND = [SERVICE, RELEASE, USER];
const JOB = [DURATION, OUTCOME, own("waited", "Waited", "In the queue, before it started.", "ms", { good: "down" }), own("attempt", "Try", "1 the first time.", "count", { good: "down" }), own("reason", "Reason", "What the job said when it failed.", "text"), own("code", "Code", "The short word the job ended with: why it waits, or why it refused.", "text"), ...AROUND];
const STATUS = own("status", "Status", "The HTTP status it answered.", "text");
const ROUTE = own("route", "Route", "The route that was asked.", "text");
const KIND = own("job", "Job", "The kind of job.", "text");
const REQUEST = [DURATION, OUTCOME, STATUS, own("method", "Method", "GET, POST.", "text"), own("queries", "Queries", "SQL statements it ran.", "count", { good: "down" }), ...AROUND];
const vital = (id: string, label: string, description: string, kind: "ms" | "measure" = "ms") => own(id, label, description, kind, { good: "down" });
const DEVICE = own("device", "Device", "Phone, tablet or computer.", "choice", { values: [value("phone", "Phone", 1), value("tablet", "Tablet", 2), value("computer", "Computer", 3)] });
const ARRIVED = own("arrived", "Arrived on", "The first page.", "text");
/** What is known of a visit. A flow of visits is split by it too. */
const CAME = [
  own("from", "Came from", "The site they came from, or the campaign. Nothing: they typed the address, or had it saved.", "text"), own("campaign", "Campaign", "utm_campaign.", "text"), own("source", "Source", "utm_source.", "text"), own("medium", "Medium", "utm_medium.", "text"),
  own("country", "Country", "Worked out from the clock of the browser.", "text"), DEVICE, own("browser", "Browser", "Its name and version.", "text"), own("system", "System", "iOS, Windows.", "text"), own("language", "Language", "The first one the browser asks for.", "text"),
];
const PAGE = [
  vital("ttfb", "First byte", "Until the server began to answer."), vital("lcp", "Main content shown", "LCP: until the largest part is there."), vital("inp", "Answer to a click", "INP: from a click to the change on the screen."),
  vital("cls", "Jumps", "CLS: how much the page moves while it loads.", "measure"), vital("hydration", "Hydration", "Until the page that the server drew can be used."),
  own("stayed", "Time there", "Until they left it, or looked away.", "ms"), ...CAME, ...AROUND,
];
const CALL = [DURATION, ENDED, STATUS, ROUTE, KIND, SERVICE, RELEASE];
const ASKED = [own("operation", "Operation", "What was asked of it: the name its client gives, or the path without its ids.", "text"), own("method", "Method", "GET, POST.", "text")];
const LEVELS = [value("debug", "Debug", 1), value("info", "Info", 2), value("warn", "Warning", 3), value("error", "Error", 4, "down"), value("fatal", "Fatal", 5, "down")];

const VISIT = [
  own("pages", "Pages", "How many they saw.", "count"), own("stayed", "Time there", "On all of its pages.", "ms"), own("onePage", "One page only", "They saw one page and left.", "flag"),
  own("signedIn", "Signed in", "The app said who it was.", "flag"), own("error", "Met an error", "A page broke, or something it called did.", "flag", { good: "down" }), ARRIVED, ...CAME, ...AROUND,
];

/** What each kind has, next to what the app says of it. */
const ADDED: Partial<Record<ThingKind, readonly ThingField[]>> = {
  event: AROUND,
  span: [DURATION, OUTCOME, ...AROUND],
  gauge: [SERVICE], counter: [SERVICE], histogram: [SERVICE],
  job: JOB, route: REQUEST, page: PAGE, call: [...ASKED, ...CALL],
  click: [own("page", "Page", "Where it was.", "text"), ...AROUND],
  address: [own("up", "Up", "It answered as it should.", "flag"), own("status", "Status", "The HTTP status it answered.", "text"), DURATION],
};
const STATE = own("state", "State", "Where each one stands now.", "choice", { values: [value("running", "On its way", 1), value("stuck", "Stuck", 2, "down"), value("failed", "Failed", 3, "down"), value("done", "Done", 4), value("ended", "Ended", 5)] });
const WAITED = own("waited", "Waited", "Since its last step.", "ms", { good: "down" });

const ours = { id: "vigie", label: "Collected by Vigie" };
const all = (id: string, label: string, icon: Icon, description: string, fields: readonly ThingField[]): Thing => ({ key: `all:${id}`, is: "all", id, label, icon, description, good: null, owner: null, group: ours, from: "vigie", at: null, fields: [...fields], said: { label: "vigie", description: "vigie" } });
/** What is there after the install, with nothing written. */
export const RECORDED: readonly Thing[] = [
  all("requests", "Requests", "service", "One for each request your apps answered.", [ROUTE, ...REQUEST]),
  all("jobs", "Jobs", "run", "One for each try of a job.", [KIND, ...JOB]),
  all("calls", "Calls to providers", "provider", "One for each call your apps made to another host.", [own("provider", "Provider", "Who was called, by the name your app gives it.", "text"), own("host", "Host", "Its address.", "text"), ...ASKED, ...CALL]),
  all("queries", "SQL queries", "database", "One for each statement, without its values.", [own("text", "Statement", "The SQL, without its values.", "text"), DURATION, ENDED, ROUTE, KIND, SERVICE, RELEASE]),
  all("logs", "Logs", "logs", "One for each line your apps wrote.", [own("level", "Level", "How serious the app says it is.", "choice", { values: LEVELS }), own("message", "Message", "What the line says.", "text"), own("error", "Error", "The class of the error.", "text"), SERVICE, RELEASE]),
  all("models", "AI answers", "agent", "One for each answer of a model.", [own("provider", "Provider", "Who runs the model.", "text"), own("model", "Model", "Which model answered.", "text"), own("agent", "Agent", "Which of your agents asked.", "text"), own("cost", "Cost", "Worked out from the public price.", "money", { unit: "USD", good: "down" }), own("read", "Tokens read", "What was sent to it.", "count", { unit: "tokens" }), own("written", "Tokens written", "What it answered.", "count", { unit: "tokens" }), DURATION, ENDED, SERVICE, RELEASE]),
  all("pages", "Pages seen", "browser", "One each time a person opens a page.", [own("page", "Page", "Its address, without its values.", "text"), ...PAGE]),
  all("visits", "Visits", "browser", "One for each visit to a site: what a browser did without a pause of 30 minutes.", VISIT),
  all("clicks", "Clicks", "browser", "One for each click on a button or a link.", [own("name", "Name", "The words a screen reader says.", "text"), own("page", "Page", "Where it was.", "text"), ...AROUND]),
];

// ── What is shown of one ─────────────────────────────────────────────────────────────────────────────────────────────

export type Saying = {
  /** Its fields that the app defined. */
  fields?: MeaningsJson;
  /** Of a flow: the name of each step, and what people call it. */
  steps?: readonly { name: string; label?: string; description?: string }[];
  /** Of a flow that many begin and fewer finish: what goes through it. */
  many?: "visit" | "user";
  about?: KeptJson & { id: string };
  /** What is written above it in the code. */
  comment?: { description?: string; fields?: Readonly<Record<string, string>> };
  /** What a person wrote on the screen. */
  screen?: { label?: string; description?: string };
  /** Somebody defined it. */
  yours?: boolean;
  at?: string;
  met?: Met[string];
  /** What the contexts of the app add. */
  around?: readonly ThingField[];
} & KeptJson;

const shadeOf = (met: readonly string[] | undefined, id: string, i: number) => ((met && met.includes(id) ? met.indexOf(id) : i) % 8) + 1;

export function fieldShown(name: string, meaning: MeaningJson, met?: readonly string[], comment?: string): ThingField {
  const { kind = "text", values, words } = meaning;
  const each = kind === "choice" ? (values ?? []).filter((one) => one !== null).map(String) : [];
  const shown = each.map((id, i): ThingValue => {
    const said = words?.[id];
    const { label, description, good } = typeof said === "string" ? { label: said } as Exclude<typeof said, string> : (said ?? {});
    return { id, label: label ?? spokenName(id), description: description ?? null, good: good ?? null, shade: shadeOf(met, id, i) };
  });
  const currency = kind === "money" && values && values.length > 1 ? null : (meaning.unit ?? null);
  return { id: name, label: meaning.label ?? spokenName(name), description: meaning.description ?? comment ?? null, kind, unit: kind === "money" ? currency : (meaning.unit ?? null), use: USE[kind], good: meaning.good ?? null, personal: meaning.personal ?? false, values: shown.length ? shown : null };
}

export function shown(is: ThingKind, id: string, said: Saying = {}): Thing {
  const { about, comment = {}, screen = {}, met = {} } = said;
  const [label, labelFrom] = said.label ? [said.label, "code" as const] : screen.label ? [screen.label, "screen" as const] : [calledBy(is, id), "name" as const];
  const [description, describedBy] = said.description ? [said.description, "code" as const] : screen.description ? [screen.description, "screen" as const] : comment.description ? [comment.description, "comment" as const] : [null, null];
  const group = about?.id ?? said.group ?? is;
  const fields = Object.entries(said.fields ?? {}).map(([name, meaning]) => fieldShown(name, meaning, met[name], comment.fields?.[name]));
  const step = said.steps && own(said.many ? "reached" : "step", said.many ? "Reached" : "Step", said.many ? "The furthest step." : "The last one it came to.", "choice", { values: said.steps.map((one, i) => ({ id: one.name, label: one.label ?? spokenName(one.name), description: one.description ?? null, good: null, shade: shadeOf(met.step, one.name, i) })) });
  // A counter that was given no amount counts the calls, and is asked for as any other.
  const bare = (is === "counter" || is === "gauge" || is === "histogram") && fields.every(({ use }) => use === "split") ? [own("value", "Value", "", is === "counter" ? "count" : "measure", { description: null, use: is === "counter" ? "sum" : "spread" })] : [];
  const added = is === "flow" ? [step!, ...(said.many ? [DURATION, ...(said.many === "visit" ? [ARRIVED, ...CAME] : []), SERVICE, RELEASE] : [STATE, WAITED, DURATION])] : (ADDED[is] ?? []);
  const known = new Set(fields.map(({ id }) => id));
  return {
    key: `${is}:${id}`, is, id, label, description,
    icon: said.icon ?? about?.icon ?? ICONS[is], good: said.good ?? null, owner: said.owner ?? about?.owner ?? null,
    group: { id: group, label: said.group ?? about?.group ?? about?.label ?? (group === is ? HEADINGS[is] : spokenName(group)) },
    from: said.yours ? "yours" : "vigie", at: said.at ?? null,
    fields: [...fields, ...bare, ...added.filter((one) => !known.has(one.id)), ...(said.around ?? []).filter((one) => !known.has(one.id) && !added.some(({ id }) => id === one.id))],
    said: { label: labelFrom, description: describedBy },
  };
}

/** One line of an answer to an agent: the name to give back, then the words a person would say. */
export const forAgent = (one: Thing) => [
  `${one.key} "${one.label}"${one.description ? `: ${one.description}` : ""}${one.good ? ` More is ${one.good === "up" ? "better" : "worse"}.` : ""}${one.owner ? ` Owner: ${one.owner}.` : ""}`,
  ...one.fields.map((field) => `  ${field.id} "${field.label}" ${[field.kind, field.unit, field.personal && "personal"].filter(Boolean).join(" ")}${field.description ? `: ${field.description}` : ""}${field.values ? ` One of ${field.values.map(({ id, label }) => `${id} "${label}"`).join(", ")}.` : ""}${field.good ? ` More is ${field.good === "up" ? "better" : "worse"}.` : ""}`),
].join("\n");
