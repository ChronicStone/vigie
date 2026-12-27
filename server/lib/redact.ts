import { ABOUT_IT, inWords, quoted, redactCards, redactEmails, redactQueries, redactSecrets } from "./secrets.ts";

/**
 * Redaction runs at ingest, before anything is stored. Nothing downstream ever sees the raw value.
 *
 * A `Masking` is what Vigie always masks plus the rules of a project, ready to run. It is built once per change of the
 * rules, and remembers what each field name means, so a rule about names costs nothing per event.
 */
export type RedactionRules = {
  /** Names of attributes, with all that is under them. `*` stands for any part: `*.iban`. */
  attributes?: readonly string[];
  /** Paths whose next segment is a secret: `/webhooks`. */
  paths?: readonly string[];
  /** Regular expressions looked for in every text. */
  patterns?: readonly { source: string; flags: string }[];
};
/** A name rule of a definitions file, which may say what to write instead. */
export type NameRule = { name: RegExp; mask: string; id: string };

/** Path segments whose next segment is a secret, such as the token in a reset link. */
const SECRET_PATHS = ["reset-password", "password/reset", "verify-email", "magic-link", "invitations"];
const pathsDetail = (paths: readonly string[]) => paths.map((path) => `/${path}/*`).join(", ");

export const RULES = [
  { id: "secret-keys", title: "Secret field names", detail: "password, token, authorization, cookie, secret, api key, credentials, one-time code, card code" },
  { id: "secret-text", title: "Secrets in text", detail: "Tokens, provider keys, private keys, passwords in addresses, password=…" },
  { id: "query-values", title: "Values in a failed query", detail: "The error of a database client keeps its query and loses what was in it: where email = ?" },
  { id: "secret-paths", title: "Paths with a secret", detail: pathsDetail(SECRET_PATHS) },
  { id: "emails", title: "E-mails in values", detail: "Masked to c***@domain" },
  { id: "cards", title: "Card numbers", detail: "Masked when the checksum of a card is right" },
];
/** How often each rule masked something since Vigie started. */
export const redactionCounts: Record<string, number> = Object.fromEntries(RULES.map((r) => [r.id, 0]));
const count = (id: string) => void (redactionCounts[id] = (redactionCounts[id] ?? 0) + 1);

/** Read from the name in words, see `inWords`. */
const SECRET_KEY = /(?:^|[._-])(?:[a-z0-9]*(?:password|passwd|passphrase|passcode|secret|(?:access|refresh|auth|session|id|client|security)token)|pwd|token|authorization|cookie|(?:access|refresh|auth|api|reset)[_-]?tokens|api[_-]?keys?|(?:private|access|encryption|signing)[_-]?key|code[_-]?verifier|(?:backup|recovery|verification)[_-]?codes?|credentials?|otp|cvv|cvc)(?:$|[._-])|(?:^|[._-])(?:signature|jwt|bearer|auth[_-]header|connect\.sid)$/;
/** `apiKey.id` or `token.id` name the thing, they are not the secret. */
const IS_ID = /(?:^|[._-])id$|Id$/;
/** A machine or a build. An address or a long number there is not about a person. Secrets still are secrets. */
const ABOUT_A_MACHINE = /^(service\.|telemetry\.|process\.|host\.)/;

/** What to do with a field, from its name alone. */
type Plan = { name: string; rule?: NameRule; mask?: { id: string; text: string }; people: boolean; cards: boolean };
export type Masking = {
  names: readonly NameRule[];
  paths: RegExp;
  /** Which rule a path comes from. */
  pathRule: (path: string) => string;
  patterns: readonly { id: string; pattern: RegExp }[];
  /** The last part of each name, looked for in JSON that was cut short and in sentences that quote JSON. A list or an object there is masked to the end of the text: where it closes is not known. */
  quoted: { pattern: RegExp; rule: (name: string) => string } | null;
  plans: Map<string, Plan>;
};

const MASKED = "[REDACTED]";
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const trimmed = (path: string) => path.replace(/^\/+|\/+\*?$/g, "");
/** Each part between two stars is taken where it first comes and never looked for again, so many stars cost no more than one. */
function nameRule(name: string): NameRule {
  const [first = "", ...others] = name.split("*").map(literal);
  const last = others.pop();
  const between = others.filter(Boolean).map((part, at) => `(?=(.*?${part}))\\${at + 1}`);
  return { id: `attribute:${name}`, mask: MASKED, name: new RegExp(`^${first}${between.join("")}${last === undefined ? "" : `.*${last}`}(?:$|\\.)`, "i") };
}
/** In a text only the two ends of a name with stars are looked for. */
function lastOf(name: string) {
  const [first = "", ...others] = name.split(".").at(-1)!.split("*").map(literal);
  return others.length ? `${first}[^"]{0,60}${others.at(-1)}` : first;
}

export function maskingOf(rules: RedactionRules = {}, more: { names?: readonly NameRule[]; paths?: readonly string[] } = {}): Masking {
  const own = [...(more.paths ?? []), ...(rules.paths ?? [])].map(trimmed).filter(Boolean);
  const paths = [...new Set([...SECRET_PATHS, ...own])].toSorted((a, b) => b.length - a.length);
  const lasts = (rules.attributes ?? []).map((name) => ({ id: `attribute:${name}`, last: lastOf(name) })).filter(({ last }) => /\w/.test(last.replace("{0,60}", "")));
  return {
    names: [...(more.names ?? []), ...(rules.attributes ?? []).map(nameRule)],
    paths: new RegExp(`(\\/(${paths.map(literal).join("|")})\\/)(?!:)([^/?#\\s"]+)`, "g"),
    pathRule: (path) => (own.includes(path) ? `path:/${path}` : "secret-paths"),
    patterns: (rules.patterns ?? []).map(({ source, flags }) => ({ id: `pattern:${source}`, pattern: new RegExp(source, [...new Set(`${flags}g`)].join("").replace("y", "")) })),
    quoted: lasts.length
      ? {
          pattern: new RegExp(`"(${lasts.map(({ last }) => last).join("|")})(\\\\{0,3}"\\s{0,3}:\\s{0,3})(?:${quoted(3)}|-?[\\d.]{1,40}|[[{][\\s\\S]*)`, "gi"),
          rule: (name) => lasts.find(({ last }) => new RegExp(`^${last}$`, "i").test(name))?.id ?? "attribute",
        }
      : null,
    plans: new Map(),
  };
}

/** What is used where no project is known, such as Vigie's own journal. */
let common = maskingOf();
export const maskByDefault = (masking: Masking) => void (common = masking);

/** Names come from outside, so only so many are remembered. The others are read again each time. */
const MOST_NAMES = 5_000;
/** One that is longer is no name that comes back. */
const MOST_NAME = 200;
function planOf(key: string, masking: Masking): Plan {
  const known = masking.plans.get(key);
  if (known) return known;
  const rule = masking.names.find(({ name }) => ((name.lastIndex = 0), name.test(key)));
  const words = inWords(key);
  const secret = SECRET_KEY.test(words) && !ABOUT_IT.test(words) && !IS_ID.test(key);
  const machine = ABOUT_A_MACHINE.test(key);
  const plan: Plan = {
    // A name can hold an address or a key too: `seen.lea@example.com`.
    name: key.includes("@") || key.includes("%") || key.length > 30 ? redactEmails(redactSecrets(key)) : key,
    ...(rule && { rule }),
    ...(rule ? { mask: { id: rule.id, text: rule.mask } } : secret && { mask: { id: "secret-keys", text: MASKED } }),
    people: !machine,
    cards: !machine && !IS_ID.test(key),
  };
  if (masking.plans.size < MOST_NAMES && key.length <= MOST_NAME) masking.plans.set(key, plan);
  return plan;
}

type Found = (id: string) => void;
/** A rule that fails must not let the text through. */
export function redactValue(key: string, value: string, masking = common, found: Found = count): string {
  try {
    return redacted(planOf(key, masking), value, masking, found);
  } catch {
    return MASKED;
  }
}

/** Text that is no attribute, such as a message or the name of a span: rules about names do not apply to it. */
export const redactText = (text: string, masking = common, found: Found = count) => redactValue("", text, masking, found);

function redacted({ name, mask, people, cards }: Plan, value: string, masking: Masking, found: Found): string {
  if (mask) {
    if (value === "" || value === mask.text) return value;
    found(mask.id);
    return mask.text;
  }
  if (value.length < 6 && !masking.patterns.length) return value;
  const named = masking.names.length ? maskNames(name, value, masking, found, 0) : value;
  let out = named ?? value;
  for (const { id, pattern } of masking.patterns) out = maskEvery(out, pattern, () => found(id));
  if (named === null && masking.quoted && out.includes('"')) {
    const { pattern, rule } = masking.quoted;
    out = out.replace(pattern, (match, last: string, colon: string, escape = "", quote = '"') => {
      if (match.includes(MASKED)) return match;
      found(rule(last));
      return `"${last}${colon}${escape}${quote}${MASKED}${escape}${quote}`;
    });
  }
  out = redactQueries(out, () => found("query-values"));
  out = redactSecrets(out, () => found("secret-text"));
  if (out.includes("/")) {
    out = out.replace(masking.paths, (match, before: string, path: string, held: string, at: number, whole: string) => {
      const rule = masking.pathRule(path);
      if (isFolder(held, whole, at, rule)) return match;
      found(rule);
      return `${before}${MASKED}`;
    });
  }
  if (people) out = redactEmails(out, () => found("emails"));
  if (cards && /\d{4}/.test(out)) out = redactCards(out, () => found("cards"));
  return out;
}

const SOURCE_FILE = /^[^\s"'()?#]*\.(?:[cm]?[jt]sx?|vue|svelte|py|rb|go|rs|java|kt|php|cs|sql|css|html?|mdx?|ya?ml|toml|sh|lock|map|test|spec)(?::\d+)*(?![\w/])/;
/** No path of a file is longer. Read to the end of the text at each path in it, a long text would take minutes. */
const MOST_PATH = 500;
/** Words, as people name pages: `sent`, `check-your-inbox`. A token has digits or capitals, or runs on without a vowel. */
const NAMED = /^(?=[a-z]*[aeiouy])[a-z]{2,14}(?:[-_][a-z]{2,14}){0,5}$/;
/** Files and folders also have capitals, dots and a date in front: `sendInvite.ts:42`, `0001_create.sql`. */
const NAMED_FILE = /^[@_.]?(?:\d{1,14}[-_])?[A-Za-z][a-z]{1,13}(?:[-_.][A-Za-z][a-z]{0,13}|[A-Z][a-z]{1,13}){0,6}(?::\d+)*$/;
/**
 * `app/invitations/services/mail.ts` holds no secret, and neither does the page `/reset-password/sent`. A path that a
 * project named itself is trusted more: only a source file is let through.
 */
function isFolder(held: string, whole: string, at: number, rule: string) {
  return SOURCE_FILE.test(whole.slice(at, at + MOST_PATH)) ? NAMED_FILE.test(held) : rule === "secret-paths" && NAMED.test(held);
}

/** JSON inside JSON is read that deep. Below it, quoted names are still looked for in the text. */
const DEEPEST = 8;
/** Masks what is under a name inside JSON, which stays as it was written when nothing in it has such a name. Null when it is not JSON. */
function maskNames(under: string, text: string, masking: Masking, found: Found, depth: number): string | null {
  if (depth >= DEEPEST || !/^\s*[[{]/.test(text)) return null;
  let inside: unknown;
  try {
    inside = JSON.parse(text);
  } catch {
    return null;
  }
  let changed = false;
  const walk = (value: unknown, path: string): unknown => {
    if (typeof value === "string") {
      const masked = maskNames(path, value, masking, found, depth + 1) ?? value;
      if (masked !== value) changed = true;
      return masked;
    }
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map((item) => walk(item, path));
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => {
        const at = path ? `${path}.${name}` : name;
        // Both `customer.iban` and `payload.customer.iban` name the bank account inside a field called payload.
        const rule = item === null || item === "" ? undefined : (planOf(at, masking).rule ?? (under ? planOf(`${under}.${at}`, masking).rule : undefined));
        if (!rule) return [name, walk(item, at)];
        found(rule.id);
        changed = true;
        return [name, rule.mask];
      }),
    );
  };
  const masked = walk(inside, "");
  return changed ? JSON.stringify(masked) : text;
}

/** The name a field has once it is stored. */
export const maskedName = (key: string, masking: Masking) => planOf(key, masking).name;

export function redactMap(map: Record<string, string>, masking = common, found: Found = count) {
  for (const key in map) {
    const value = redactValue(key, map[key]!, masking, found);
    const { name } = planOf(key, masking);
    if (name !== key) delete map[key];
    map[name] = value;
  }
  return map;
}

/** Vigie keeps some fields under a name of its own, written after the masking. A rule may name either, so what `write` adds is masked again under that name. */
export function maskAdded(map: Record<string, string>, masking: Masking, write: () => void) {
  const sent = new Set(Object.keys(map));
  write();
  for (const key of Object.keys(map)) if (!sent.has(key)) map[key] = redactValue(key, map[key]!, masking);
}

/**
 * A project's own expression can be slow on a long text, so it reads a piece at a time. Pieces overlap, and what was found
 * in any of them is masked: a cut never hides a match.
 */
export const PIECE = 4_096;
const OVERLAP = 512;
function maskEvery(text: string, pattern: RegExp, found: () => void) {
  const spans: [number, number][] = [];
  for (let at = 0; at === 0 || at + OVERLAP < text.length; at += PIECE - OVERLAP) {
    for (const match of text.slice(at, at + PIECE).matchAll(pattern)) if (match[0]) spans.push([at + match.index, at + match.index + match[0].length]);
  }
  if (!spans.length) return text;
  spans.sort(([a], [b]) => a - b);
  let out = "";
  let done = 0;
  for (const [start, end] of spans) {
    if (end <= done) continue;
    if (start >= done) {
      out += text.slice(done, start) + MASKED;
      found();
    }
    done = end;
  }
  return out + text.slice(done);
}

/** Something recorded, as it is stored. */
export type Recorded = { text?: string; attributes: Readonly<Record<string, string>> };
export type Masked = { field: string; before: string; after: string; rules: string[] };
/** The text of an event has no name of its own. */
export const TEXT = "message";

/**
 * What new rules would change on these events, field by field. `before` is what the rules in use leave, so an old event
 * recorded under weaker rules shows only what the new ones add.
 */
export function preview(events: readonly Recorded[], rules: Masking, now: Masking = common): Masked[][] {
  const quiet = () => {};
  return events.map(({ text = "", attributes }) => {
    const seen: Masked[] = [];
    const compare = (field: string, key: string, value: string) => {
      const before = redactValue(key, value, now, quiet);
      const by = new Set<string>();
      const after = redactValue(key, value, rules, (id) => by.add(id));
      if (before !== after) seen.push({ field, before, after, rules: [...by].filter((id) => id.includes(":")) });
    };
    if (text) compare(TEXT, "", text);
    for (const [key, value] of Object.entries(attributes)) compare(key, key, value);
    return seen;
  });
}
