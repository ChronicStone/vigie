import type * as Channels from "node:diagnostics_channel";
import type * as Files from "node:fs";
import type * as Modules from "node:module";
import type * as Nets from "node:net";
import type * as Machine from "node:os";
import type * as Decoders from "node:string_decoder";
import type * as Safes from "node:tls";
import type * as Terminals from "node:tty";
import type * as Urls from "node:url";
import type * as Util from "node:util";
import type * as Threads from "node:worker_threads";

type Builtin = { "node:diagnostics_channel": typeof Channels; "node:fs": typeof Files; "node:module": typeof Modules; "node:net": typeof Nets; "node:os": typeof Machine; "node:string_decoder": typeof Decoders; "node:tls": typeof Safes; "node:tty": typeof Terminals; "node:url": typeof Urls; "node:util": typeof Util; "node:worker_threads": typeof Threads };
/** A part of Node, where there is one. An import would stop an app at the edge, where there is none, and Next.js builds such an app without a word. */
export function builtin<Name extends keyof Builtin>(name: Name): Builtin[Name] | undefined {
  try {
    const part: unknown = globalThis.process?.getBuiltinModule?.(name);
    return part as Builtin[Name] | undefined;
  } catch {
    return undefined;
  }
}
