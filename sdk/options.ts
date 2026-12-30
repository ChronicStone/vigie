/** What an app says of itself to Vigie, however it starts: a preload, the config of a framework, or `vigie.start({ … })`. */
import { mayComeFrom } from "./paths.ts";
import { say } from "./say.ts";

/**
 * A library that nothing sees loaded, on Bun, in a compiled binary and on a serverless host, is given itself:
 * `follow: { redis: Redis, pg }`. On Node.js, what is installed is followed without a word.
 */
export type Follow = {
  /** `Redis` of ioredis, or a client of it. */
  redis?: unknown;
  /** `import * as pg from "pg"`. */
  pg?: unknown;
  /** `import http from "node:http"`. */
  http?: unknown;
  https?: unknown;
  /** The lines that the app writes with its own logger: pino, winston, bunyan, and the one of Adonis or Nest. They are sent as they are printed. `false`: they stay here. */
  logs?: boolean;
  /** What is printed by anything else: a logger that has no name here, `console`, `process.stdout`. It is a line too, except in a command, which prints its result. `false`: only what its loggers write. `true`: in a command as well. */
  console?: boolean;
  /** `import winston from "winston"`, in a compiled binary. */
  winston?: unknown;
  /** `import bunyan from "bunyan"`, in a compiled binary. */
  bunyan?: unknown;
  /** `import * as evlog from "evlog/diagnostics"`, in a compiled binary. */
  evlog?: unknown;
  /** `import pino from "pino"`, in a compiled binary, before pino 9.10. A later one is heard anyway. */
  pino?: unknown;
};
/** By the host that is called: its name, or its name and what each of its addresses does. */
export type Providers = Record<string, string | { name?: string; /** `{ "POST /labels/:id": "labels.update" }` */ operations?: Record<string, string | AskedFor> }>;
/** `expected`: the answers from 400 on that are no failure here, such as a 404 for what is not ready yet. */
export type AskedFor = { name: string; expected?: readonly number[] };
export type VigieOptions = {
  /** What this process is called: "api", "worker". */
  service: string;
  /** Where Vigie runs. Without it nothing is sent, as in tests. */
  url?: string;
  /** The key of an app. A Vigie on your machine needs none. */
  key?: string;
  environment?: string;
  release?: string;
  /** `() => import("./vigie")`: what you define about this app. */
  definitions?: () => unknown;
  /** Beside `token`, `password`, `signature` and the like, which are secrets everywhere. */
  secrets?: {
    /** What the next part of an address is a secret of: `webhooks` for `/webhooks/:token`. */
    paths?: string[];
    /** Names in a query: `code` for `/callback?code=…`. */
    query?: string[];
  };
  follow?: Follow;
  providers?: Providers;
  /** The hosts of your own services on the internet, `api.shop.example` or `*.shop.example`. A trace goes on there, and their addresses are kept. What only your network knows, `localhost` or `billing`, is yours already. */
  own?: string[];
  ignore?: {
    /** Requests to leave out: `/health`. */
    paths?: string[];
    /** Commands to leave out: `migration:run`, or `queue:*`. */
    commands?: string[];
    /** `true`: no e-mail is counted. */
    mail?: boolean;
  };
};
/** The names of 2.3, which stay for all of 2.x. */
export type Before = { /** The same as `secrets.paths`. */ secretPaths?: string[]; /** The same as `secrets.query`. */ secretQuery?: string[]; /** The same as `ignore.paths`. */ ignorePaths?: string[] };

export type Operation = { method: string; path: RegExp; template: string; name: string; expected?: readonly number[] };
export type Provider = { host: string; name?: string; operations: Operation[] };
export type Settled = {
  secrets: { paths: string[]; names: string[] };
  ignore: { paths: string[]; commands: string[]; mail: boolean };
  own: string[];
  providers: Provider[];
  /** Whether the lines of its logger leave, and all else that is printed. Undefined: nobody said. */
  logs: boolean;
  console?: boolean;
};

/** `POST /labels/:id`, or `/labels` for every method. What is asked for on their side is in no name of ours. */
function operationOf([said, is]: [string, string | AskedFor]): Operation {
  const { name, expected } = typeof is === "string" ? { name: is } as AskedFor : is;
  const [, method = "", template = "/"] = /^(?:([A-Za-z]+)\s+)?(\S+)$/.exec(said.trim()) ?? [];
  const parts = template.replace(/\/+$/, "").split("/").map((part) => (part.startsWith(":") ? "[^/]+" : part === "*" ? ".*" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  return { method: method.toUpperCase(), path: new RegExp(`^${parts.join("/")}/*$`), template, name, ...(expected && { expected }) };
}
export function settle({ follow = {}, secrets = {}, ignore = {}, own = [], providers = {}, secretPaths = [], secretQuery = [], ignorePaths = [] }: Omit<VigieOptions, "service"> & Before): Settled {
  return {
    secrets: { paths: [...(secrets.paths ?? []), ...secretPaths], names: [...(secrets.query ?? []), ...secretQuery] },
    ignore: { paths: [...(ignore.paths ?? []), ...ignorePaths], commands: ignore.commands ?? [], mail: ignore.mail === true },
    own: own.map((host) => host.toLowerCase()),
    logs: follow.logs !== false,
    ...(typeof follow.console === "boolean" && { console: follow.console }),
    providers: Object.entries(providers).map(([host, is]) => {
      const { name, operations = {} } = typeof is === "string" ? { name: is } : is;
      return { host: host.toLowerCase(), ...(name && { name }), operations: Object.entries(operations).map(operationOf) };
    }),
  };
}

type Patch = (modules: Readonly<Record<string, unknown>>) => string[];
type Place = { settled: Settled; /** How the one that follows this process is given a library. */ patch?: Patch; /** The status that its framework answers with, when it is given this error. */ statusOf?: (error: unknown) => unknown; /** An app of 2.3 has a config of OpenTelemetry, which may send the lines of its logger to Vigie too: this hears what it sends. */ hearOwn?: () => void; /** Its framework writes the class that speaks under `context`. */ hasClasses?: boolean; /** This process is a command. */ isCommand?: boolean; /** What was printed without its end is a line, before all leave. */ endPieces?: (isNow?: boolean) => Promise<void> | void; /** OpenTelemetry tells of each logger as it is loaded. */ findsLoggers?: boolean; started?: { service: string; flush(): Promise<void>; stop(): void } };
/** On the process: what follows it is one copy of this package, and the app that says how may hold another. */
export const place = (): Place => ((globalThis as unknown as Record<symbol, Place>)[Symbol.for("vigie@1.options")] ??= { settled: settle({}) });

/** `localhost`, `billing`, `10.0.3.7`, `billing.internal`: nobody else can be behind it. */
const INSIDE = /^(?:[^.:]+|.+\.(?:localhost|local|internal|lan|home\.arpa|svc|cluster\.local)|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(?:1[6-9]|2\d|3[01])\.[\d.]+|\[?::1\]?|\[?f[cd][\da-f]{2}:[\da-f:]+\]?)$/;
const isHost = (host: string, one: string) => mayComeFrom(`https://${host}`, [`https://${one}`]);
export function isOwn(host: string): boolean {
  const asked = host.toLowerCase();
  return INSIDE.test(asked) || place().settled.own.some((one) => isHost(asked, one));
}
export const providerOf = (host: string): Provider | undefined => place().settled.providers.find((one) => isHost(host.toLowerCase(), one.host));
/** `queue:*` is all that begins with `queue:`. */
export const isIgnoredCommand = (name: string) => place().settled.ignore.commands.some((one) => (one.endsWith("*") ? name.startsWith(one.slice(0, -1)) : name === one));

/** Gives what could not be followed, with why, once. */
export function sayUnfollowed(names: readonly string[], why: string): void {
  if (names.length) say(`follow: ${names.join(", ")} ${names.length > 1 ? "are" : "is"} not followed. ${why}`);
}
