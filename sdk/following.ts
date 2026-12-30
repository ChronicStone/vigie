/** What Vigie follows by itself in a process, whoever started OpenTelemetry in it: the calls, whom they are asked of, and the libraries that it was given. */
import { secretAddresses } from "./addresses.ts";
import { expectStep, IN_CALL, nameStep, noteStep, tallyStep } from "./calls.ts";
export { after, atEnd, enough } from "./leaving.ts";
import { notes } from "./notes.ts";
import { type Before, isOwn, place, providerOf, sayUnfollowed, settle, type VigieOptions } from "./options.ts";
import { beginSpan, spanIn } from "./otel.ts";
import { hearEvlog } from "./evlog.ts";
import { followLoggers, hearLibrary } from "./loggers.ts";
export { tell } from "./told.ts";
export { unseen } from "./unseen.ts";
import { forgetLines, type Lines, linesOf, openLines, overhear } from "./lines.ts";
import { isCall, quietOutside } from "./outside.ts";
import { hideInSpan } from "./queries.ts";
import { followSends, statementPattern } from "./redis.ts";
import { forTests, isHeard, type Log, openLog, tellSeen } from "./recorder.ts";
import { lastWords, newest } from "./last-words.ts";
import { listed } from "./parts.ts";
import { type Around } from "./requests.ts";
import { isOurs } from "./place.ts";
import { inDevelopment, quietly, say, type Wire } from "./runtime.ts";
import { isShared, viewFor } from "./view.ts";
import { whyOf } from "./why.ts";

type Step = Parameters<typeof nameStep>[0] & { kind?: number; duration?: readonly [number, number] };
const said = (attributes: Record<string, unknown>, ...names: string[]) => names.map((name) => attributes[name]).find((value) => value !== undefined);
const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** Its provider and what was asked of it, in the words of the app. The address itself stays here. */
function nameCall(step: Step): void {
  const { attributes } = step;
  const provider = providerOf(textOf(said(attributes, "server.address", "net.peer.name")));
  if (!provider) return;
  const asked = textOf(said(attributes, "url.path", "http.target")) || textOf(said(attributes, "url.full", "http.url")).replace(/^[a-z]+:\/\/[^/?#]*/i, "");
  const path = asked.replace(/[?#].*$/, "") || "/";
  const method = textOf(said(attributes, "http.request.method", "http.method")).toUpperCase();
  const operation = provider.operations.find((one) => (!one.method || one.method === method) && one.path.test(path));
  if (step.ended) expectStep(step, operation?.expected);
  if (attributes["peer.service"] !== undefined) return;
  nameStep(step, { provider: provider.name ?? provider.host, ...(operation && { operation: operation.name, template: operation.template }) });
}

/** Of a command that another instrumentation wrote down: its key, `session:8f2c…`, is whose it is. */
function foldKeys({ attributes }: Step): void {
  if (said(attributes, "db.system.name", "db.system") !== "redis") return;
  for (const name of ["db.query.text", "db.statement"]) if (typeof attributes[name] === "string") attributes[name] = statementPattern(attributes[name]);
}

/** For a test: what is asked of somebody else, and of a provider that has a name. */
function tellCall({ attributes, duration = [0, 0] }: Step): void {
  const host = textOf(said(attributes, "server.address", "net.peer.name"));
  if (!isHeard() || (isOwn(host) && !attributes["peer.service"])) return;
  const status = Number(said(attributes, "http.response.status_code", "http.status_code")) || undefined;
  const failed = status === undefined || (status >= 400 && attributes["provider.answer"] !== "ok");
  tellSeen({ call: { adapter: "@vigiejs/sdk", provider: textOf(attributes["peer.service"]) || host, operation: textOf(attributes["provider.operation"] ?? said(attributes, "http.request.method", "http.method")), host, ...(status && { status }), outcome: failed ? "failed" : "ok", ...(failed && { reason: textOf(attributes["error.type"]) || String(status ?? "Error") }), durationMs: Math.round(duration[0] * 1_000 + duration[1] / 1e6) } });
}

const MOST_STOPS = 20;
const stops = new Set<string>();
/** A service of yours on the internet looks like any other company, and its half of the trace is missing without a word. One that `providers` names is known not to be yours. */
function sayStop(host: string): void {
  if (!host || !inDevelopment() || stops.has(host) || stops.size >= MOST_STOPS || providerOf(host)) return;
  stops.add(host);
  say(`A trace stops at ${host}. If it is a service of yours, let it go on there: own: ["${host}"].`);
}

/** A processor of spans, to be put before the one that sends them. It hears of a call before it is sent, so nothing of it has left when it is named. */
export function following() {
  const quiet = quietOutside(isOwn, sayStop);
  /** Whose call it is, as it begins: the answer may come outside of what asked. */
  const asked = notes<object, Log>("asked");
  return {
    onStart(span: object, around?: object) {
      if (!isOurs()) return;
      if (!isShared()) quiet.onStart();
      const step = span as Step;
      if (!isCall(step)) return;
      quietly(() => {
        const log = openLog();
        if (!isShared()) nameCall(step);
        noteStep(step, log, around as Around | undefined);
        // One that is inside a `vigie.call` is counted by it.
        if (log && !(around as Around | undefined)?.getValue(IN_CALL)) asked.set(span, log);
      });
    },
    onEnd(span: object) {
      quietly(() => {
        // Of somebody else's traces only the secrets are taken out, as they always were.
        if (!isOurs()) return hideInSpan(span);
        const step = isShared() ? viewFor(span as Step) : (span as Step);
        if (isCall(step)) {
          nameCall(step);
          tellCall(step);
          tallyStep(span as Step, asked.get(span));
          quiet.onEnd(step);
        }
        foldKeys(step);
        hideInSpan(step);
        if (step !== span) hideInSpan(span);
      });
    },
    forceFlush: async () => {},
    shutdown: async () => {},
  };
}

/** ioredis gives its class as itself, as its default, or as `Redis`. */
const classesOf = (given: unknown) => {
  const { default: own, Redis } = (given ?? {}) as { default?: unknown; Redis?: unknown };
  return [given, Redis, own].filter((one) => typeof one === "object" || typeof one === "function") as object[];
};
const NEED = "Vigie has to start OpenTelemetry first: --import @vigiejs/sdk/register, or the start of your framework. https://vigie.chronicstone.dev/docs/start/node#follow";
const KNOWN = ["redis", "pg", "http", "https"];
const LOGGERS = ["pino", "winston", "bunyan", "evlog"];

/** Said once for the process, or again by the config of a framework: what comes later says more, and forgets nothing. `byItself`: by `vigie.start`, in an app without a framework of ours. */
export function begin(options: Omit<VigieOptions, "service"> & Before & { service?: string }, byItself = false) {
  const here = place();
  const { settled } = here;
  const more = settle(options);
  here.settled = {
    secrets: { paths: [...new Set([...settled.secrets.paths, ...more.secrets.paths])], names: [...new Set([...settled.secrets.names, ...more.secrets.names])] },
    ignore: { paths: [...new Set([...settled.ignore.paths, ...more.ignore.paths])], commands: [...new Set([...settled.ignore.commands, ...more.ignore.commands])], mail: settled.ignore.mail || more.ignore.mail },
    own: [...new Set([...settled.own, ...more.own])],
    providers: [...more.providers, ...settled.providers.filter(({ host }) => !more.providers.some((one) => one.host === host))],
    logs: settled.logs && more.logs,
    // The config of a framework comes after a preload, and one word is enough to say no.
    ...((settled.console ?? more.console) !== undefined && { console: settled.console !== false && more.console !== false }),
  };
  secretAddresses(here.settled.secrets);
  quietly(() => followGiven(options.follow));
  // From here on, and not from the first event: a framework writes while it starts.
  if (options.url || here.started) listen();
  else if (here.settled.logs) quietly(hearEvlog);
  if (!here.settled.logs) forgetLines();
  const { started } = here;
  // A framework reads its own, once its app has started.
  if (byItself && options.definitions) readDefinitions(options.definitions);
  if (byItself && started && started.service !== options.service) say(`This process has started as ${started.service}, which is the name that Vigie shows. Set VIGIE_SERVICE to call it ${options.service}.`);
  return started;
}

function listen() {
  if (!place().settled.logs) return;
  openLines();
  quietly(followLoggers);
}
forTests().hearLines ??= (say) => {
  const end = overhear(say);
  listen();
  return end;
};
/** The lines of its loggers, for whoever sends what this process says. */
export function linesTo(url: string | undefined, resource: Wire, wake: () => void, now: () => unknown, events: Wire[], key?: string): Lines | undefined {
  if (!url) return undefined;
  listen();
  const to = { url, key, path: "/v1/events" };
  // Whoever listens closes a socket that says nothing, so one is there again as soon as there is something to say.
  const { send, last } = linesOf(resource, () => (keepOpen(), wake()), now);
  const keepOpen = lastWords({ ...to, take: (most) => newest(events, listed, most) });
  lastWords({ ...to, take: last });
  return {
    async send(how) {
      const stopped = await send(how);
      if (stopped === undefined) keepOpen();
      return stopped;
    },
    last,
  };
}

const makeRedisStep = (name: string, options: { kind: number; attributes: object }) => (spanIn() ? (beginSpan("@vigiejs/sdk", name, options as never) as never) : undefined);
function followGiven(follow: object = {}): void {
  const { redis, logs: _, console: __, ...given } = Object.fromEntries(Object.entries(follow).filter(([, given]) => given)) as Record<string, unknown>;
  const rest = Object.fromEntries(Object.entries(given).filter(([name, library]) => !LOGGERS.includes(name) || !hearLibrary(name, library)));
  const [modules, unknown] = [Object.entries(rest).filter(([name]) => KNOWN.includes(name)), Object.keys(rest).filter((name) => !KNOWN.includes(name))];
  sayUnfollowed(unknown, `Vigie follows ${[...KNOWN, ...LOGGERS].join(", ")}.`);
  if (redis && !classesOf(redis).some((one) => followSends(one, makeRedisStep))) sayUnfollowed(["redis"], "It takes `Redis` of ioredis, or a client of it.");
  if (!modules.length) return;
  const { patch } = place();
  const done = patch?.(Object.fromEntries(modules)) ?? [];
  const names = modules.map(([name]) => name);
  sayUnfollowed(names.filter((name) => !done.includes(name)), patch ? "This version of it is not one that OpenTelemetry follows." : NEED);
}

/** Of an app that has no framework: a mistake in them never stops it. What reads them needs Node, and is loaded only then. */
function readDefinitions(definitions: () => unknown): void {
  Promise.all([import("./answering.ts"), import("./known.ts")])
    .then(async ([{ reading }, { want }]) => {
      const { wanted, problems } = await reading(definitions);
      want(wanted);
      for (const { at, says } of problems) say(`${at}: ${says}`);
    })
    .catch((error: unknown) => say(`The definitions cannot be read, so nothing they name is sent. ${whyOf(error)}`));
}
