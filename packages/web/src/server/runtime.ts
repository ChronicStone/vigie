import type * as Hooks from "node:async_hooks";
import type * as Channels from "node:diagnostics_channel";
import type * as Files from "node:fs";
import type * as Modules from "node:module";
import type * as Net from "node:net";
import type * as Tls from "node:tls";

type Builtin = { "node:async_hooks": typeof Hooks; "node:diagnostics_channel": typeof Channels; "node:fs": typeof Files; "node:module": typeof Modules; "node:net": typeof Net; "node:tls": typeof Tls };

/** A part of Node, where there is one. An import would stop the app where there is none, such as at the edge. */
export function builtin<Name extends keyof Builtin>(name: Name): Builtin[Name] | undefined {
  try {
    const part: unknown = globalThis.process?.getBuiltinModule?.(name);
    return part as Builtin[Name] | undefined;
  } catch {
    return undefined;
  }
}

const told = new Set<string>();
/** What goes wrong in what is ours is said once, and never stops the app. */
export function leftOut(error: unknown): void {
  const name = (error as Error | null)?.name ?? "Error";
  if (told.has(name)) return;
  told.add(name);
  console.warn(`vigie: something was left out, and the app goes on: ${name}`);
}
