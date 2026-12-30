/**
 * The commands of ioredis, as steps of the request or the job that makes them, where the instrumentation of OpenTelemetry
 * is never told that the package was loaded: Bun, and a compiled binary. A step holds the command and what its key looks
 * like, and never a value.
 */
import { readOnceClean } from "./again.ts";
import { quietly } from "./quietly.ts";

type Attributes = Record<string, unknown>;
type Step = { setStatus(status: { code: number; message?: string }): unknown; setAttributes(of: Attributes): unknown; end(): void };
/** Gives nothing where no work goes on: the chatter of a connection is nobody's. */
export type MakeRedisStep = (name: string, options: { kind: number; attributes: Attributes }) => Step | undefined;
type Command = { name?: unknown; args?: readonly unknown[]; promise?: Promise<unknown>; getKeys?(): unknown[] };
type Send = ((this: { sendCommand?: Send }, command: Command, ...rest: unknown[]) => unknown) & { __wrapped?: boolean };

const [CLIENT, ERROR] = [2, 2];
const FOLLOWED = Symbol.for("vigie.redis");
const LONGEST = 120;
/** Their first word names what is spoken of, and is no key. */
const NAMED = new Set(["publish", "spublish", "subscribe", "unsubscribe", "psubscribe", "punsubscribe", "ssubscribe", "sunsubscribe"]);

/** What a client says to open its connection, in the middle of whatever was first to need it. */
const OF_THE_CONNECTION = new Set(["auth", "hello", "client", "info", "select", "readonly", "ping", "quit"]);

const HEX = "[0-9a-f]{1,4}";
/** An address of the network, in both ways to write one. The second has the separator of keys in it. */
const ADDRESS = new RegExp(`(?<![\\w.])(?:::ffff:)?\\d{1,3}(?:\\.\\d{1,3}){3}(?![\\w.])|(?<!\\w)(?:(?:${HEX}:){7}${HEX}|(?:${HEX}:){1,6}:(?:${HEX}(?::${HEX})*)?|::${HEX}(?::${HEX})*)(?!\\w)`, "gi");
const UUID = /[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}/gi;
/** A number, or something as long as a token that no person would write as a word. */
const isId = (part: string) => /^\+?\d+$/.test(part) || (/^(?=.*\d)[0-9a-f]{8,}$/i.test(part) || (part.length > 15 && /\d/.test(part) && /^[\w+=~.%-]+$/.test(part)));

/** `session:8f2c…` is `session:*`: which part of the app it is, and never whom it is of. */
export function keyPattern(key: unknown): string {
  const text = typeof key === "string" ? key : ArrayBuffer.isView(key) ? new TextDecoder().decode(key) : "";
  const folded = text.slice(0, 4 * LONGEST).replace(/[^\s:/]+(?:@|%40)[^\s:/]+/g, "*").replace(ADDRESS, "*").replace(UUID, "*");
  return folded.split(/([:/{}|,\s]+)/).map((part) => (isId(part) ? "*" : part)).join("").slice(0, LONGEST);
}

/** `get session:8f2c…`, as others write a command: its keys as above, and nothing after what is no text. */
export const statementPattern = readOnceClean((statement) => keyPattern(statement.split(/[^\P{Cc}\s]|\ufffd/u, 1)[0]!.trimEnd()));

function keyOf(name: string, command: Command): unknown {
  if (NAMED.has(name)) return command.args?.[0];
  try {
    // ioredis knows where each command has its key: the first word of `eval` is a script, and that of `auth` a password.
    return command.getKeys?.()[0];
  } catch {
    return undefined;
  }
}

/** On the class, or on the class of one client: from then on every client of it is followed. Once, however often it is asked. False: it is no client of ioredis. */
export function followSends(redis: { prototype: object } | object, make: MakeRedisStep): boolean {
  const holder = (typeof redis === "function" ? (redis as { prototype: object }).prototype : withSend(redis)) as { sendCommand?: Send; [FOLLOWED]?: boolean } | undefined;
  const send = holder?.sendCommand;
  if (!holder || !send) return false;
  // OpenTelemetry follows it already.
  if (holder[FOLLOWED] || send.__wrapped) return true;
  Object.defineProperty(holder, FOLLOWED, { value: true });
  /** One that waited for the connection, or was sent to another node, comes by again. */
  const passed = new WeakSet<Command>();
  holder.sendCommand = function sendCommand(command, ...rest) {
    // It may come to follow it later, around this.
    const step = this.sendCommand?.__wrapped || passed.has(command) ? undefined : begin(command, make);
    passed.add(command);
    if (!step) return send.call(this, command, ...rest);
    const fails = (error: unknown) => {
      // `WRONGTYPE Operation against a key…`: the first word is what went wrong, and the rest may repeat a value.
      const { message, code, name } = (error ?? {}) as { message?: unknown; code?: unknown; name?: unknown };
      const kind = /^[A-Z][A-Z_]+(?= |$)/.exec(String(message))?.[0] ?? String(code ?? name ?? "Error");
      step.setAttributes({ "error.type": kind });
      step.setStatus({ code: ERROR, message: kind });
      step.end();
    };
    let sent: unknown;
    try {
      sent = send.call(this, command, ...rest);
    } catch (error) {
      fails(error);
      throw error;
    }
    Promise.resolve(command.promise ?? sent).then(() => step.end(), fails);
    return sent;
  };
  return true;
}
/** Where a client has it from. A client of its own class has it further up. */
function withSend(client: object) {
  let holder: object | null = client;
  while (holder && !Object.hasOwn(holder, "sendCommand")) holder = Object.getPrototypeOf(holder) as object | null;
  return holder ?? undefined;
}

function begin(command: Command, make: MakeRedisStep): Step | undefined {
  return quietly(() => {
    const name = String(command.name).toLowerCase();
    if (OF_THE_CONNECTION.has(name)) return undefined;
    return make(`redis ${name}`, { kind: CLIENT, attributes: { "db.system": "redis", "db.statement": `${name} ${keyPattern(keyOf(name, command))}`.trim() } });
  });
}
