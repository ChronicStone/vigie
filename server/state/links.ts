import { type Doer } from "../access/types.ts";
import { createToken } from "./tokens.ts";

/**
 * Linking an app from its terminal, like `gh auth login`: the installer asks for a code, someone
 * signed in to Vigie allows it, and the installer picks up an ingest key once. Nothing is stored:
 * a request lives 10 minutes in memory, and a restart only means running the installer again.
 */
type Wanted = { /** Where the installer runs, as `visitorAt` says it. */ from: string; service: string; /** Its apps that people open in a browser. Each gets a key of its own, for this person's machine. */ pages?: readonly string[]; /** False when nothing but pages asks. */ server?: boolean };
type Link = { from: string; code: string; secret: string; service: string; pages: string[]; server: boolean; created: number; status: "pending" | "approved" | "denied"; key?: string; pageKeys?: Record<string, string>; environment?: string };

const TTL_MS = 10 * 60_000;
/** Anyone may ask, so what one place asks for leaves room for the others. */
const MOST_FROM_ONE = 20;
const MOST_PENDING = 5000;
const MOST_PAGES = 20;
/** Where a page runs while it is written. For the real site, someone makes a key that names it. */
const WHILE_WRITTEN = ["http://localhost", "http://127.0.0.1"];
const links = new Map<string, Link>();
/** Once it has its key, the installer may still ask whether its app was heard, for as long as somebody needs to start it. */
const LISTENS_MS = 30 * 60_000;
const given = new Map<string, { since: number; environment?: string }>();

const prune = () => {
  for (const [secret, link] of links) if (Date.now() - link.created > TTL_MS) links.delete(secret);
  for (const [secret, { since }] of given) if (Date.now() - since > LISTENS_MS) given.delete(secret);
};

/** No 0/O or 1/I, so the code reads aloud and survives a screenshot. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const makeCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
};

const nameOf = (text: string) => text.trim().slice(0, 80).replace(/[^\w.\-]/g, "-");
export function startLink({ from, service, pages = [], server = true }: Wanted) {
  prune();
  const pending = [...links.values()].filter((l) => l.status === "pending");
  if (pending.length >= MOST_PENDING || pending.filter((l) => l.from === from).length >= MOST_FROM_ONE) throw new Error("Too many apps are waiting to be linked. Try again in a few minutes.");
  const named = [...new Set(pages.map(nameOf).filter(Boolean))].slice(0, MOST_PAGES);
  const link: Link = { from, code: makeCode(), secret: Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url"), service: nameOf(service) || "app", pages: named, server: server || !named.length, created: Date.now(), status: "pending" };
  links.set(link.secret, link);
  return { code: link.code, secret: link.secret, expiresIn: TTL_MS / 1000 };
}

/** The installer polls with its secret. An approved key is handed out once, then forgotten. */
export function pollLink(secret: string) {
  prune();
  const link = links.get(secret);
  if (!link) return { status: "expired" as const };
  if (link.status !== "approved") return { status: link.status };
  links.delete(secret);
  given.set(secret, { since: Date.now(), environment: link.environment });
  return { status: "approved" as const, key: link.key, pages: link.pageKeys, environment: link.environment };
}

/** What an installer with this secret may be told about: the environment of its key, from when it got it. */
export function listeningWith(secret: string) {
  prune();
  return given.get(secret);
}

const byCode = (code: string) => {
  prune();
  const wanted = code.trim().toUpperCase();
  return [...links.values()].find((l) => l.code === wanted && l.status === "pending");
};

export function linkRequest(code: string) {
  const link = byCode(code);
  return link ? { service: link.service, pages: link.pages, code: link.code, created: link.created } : null;
}

export function answerLink(input: { code: string; allow: boolean; environment?: string }, by: Doer) {
  const link = byCode(input.code);
  if (!link) return null;
  if (!input.allow) {
    link.status = "denied";
    return { service: link.service, allowed: false };
  }
  let { environment } = input;
  const keyOf = (key: Parameters<typeof createToken>[0]) => {
    const made = createToken({ ...key, environment }, by);
    // As Vigie calls it: what the app sends is heard under that name.
    ({ environment } = made);
    return made.secret;
  };
  if (link.server) link.key = keyOf({ kind: "ingest", name: link.service });
  link.pageKeys = Object.fromEntries(link.pages.map((name) => [name, keyOf({ kind: "browser", name, sites: WHILE_WRITTEN })]));
  link.status = "approved";
  link.environment = environment;
  return { service: link.service, allowed: true, environment };
}
