import type * as Files from "node:fs";
import type * as Modules from "node:module";
import type * as Urls from "node:url";

type Builtin = { "node:fs": typeof Files; "node:module": typeof Modules; "node:url": typeof Urls };
/** A part of Node, where there is one. An import would stop an app at the edge, where there is none, and Next.js builds such an app without a word. */
export function builtin<Name extends keyof Builtin>(name: Name): Builtin[Name] | undefined {
  try {
    const part: unknown = globalThis.process?.getBuiltinModule?.(name);
    return part as Builtin[Name] | undefined;
  } catch {
    return undefined;
  }
}
