import type * as Hooks from "node:async_hooks";
import type * as Channels from "node:diagnostics_channel";
import type * as Files from "node:fs";
import type * as Modules from "node:module";

type Builtin = { "node:async_hooks": typeof Hooks; "node:diagnostics_channel": typeof Channels; "node:fs": typeof Files; "node:module": typeof Modules };

/** A part of Node, where there is one. An import would stop the app where there is none, such as at the edge. */
export function builtin<Name extends keyof Builtin>(name: Name): Builtin[Name] | undefined {
  try {
    const part: unknown = globalThis.process?.getBuiltinModule?.(name);
    return part as Builtin[Name] | undefined;
  } catch {
    return undefined;
  }
}
