/** A library whose class is given with a little more: on Node.js as OpenTelemetry does it, on Bun as Bun lets who comes first. */
import { type Instrumentation } from "./beside.ts";
import { VERSION } from "./runtime.ts";
import { type Api } from "./servers.ts";

/** `follow` gives what the library exports, with ours in its place. */
export type Library<Exports extends object> = { name: string; versions: string; follow(exports: Exports, api: Api): Partial<Exports> };
type Definition = { name: string; supportedVersions: string[]; files: never[]; patch(exports: object): object };
export type Base = new (name: string, version: string, config: object) => Instrumentation;

/** For Node.js: what OpenTelemetry does for the libraries that it knows. */
export function onNode<Exports extends object>(base: Base, { name, versions, follow }: Library<Exports>, api: Api): Instrumentation {
  const patch = (exports: object) => {
    const ours = follow(exports as Exports, api);
    try {
      return Object.assign(exports, ours);
    } catch {
      // Of `require`, which gives what cannot be written to.
      return { ...exports, ...ours };
    }
  };
  class Follows extends base {
    init(): Definition {
      return { name, supportedVersions: [versions], files: [], patch };
    }
  }
  return new Follows(`@vigiejs/sdk/${name}`, VERSION, {});
}

type Builder = { module(name: string, does: () => Promise<{ exports: object; loader: "object" }>): void };
type Bun = { plugin(plugin: { name: string; setup(build: Builder): void }): void; resolveSync(name: string, from: string): string };
export function onBun<Exports extends object>({ name, follow }: Library<Exports>, api: Api) {
  const bun = (globalThis as { Bun?: Bun }).Bun;
  if (!bun) return;
  let path: string;
  try {
    path = bun.resolveSync(name, process.cwd());
  } catch {
    return;
  }
  bun.plugin({
    name: `vigie:${name}`,
    setup: (build) =>
      build.module(name, async () => {
        const exports = (await import(path)) as Exports;
        return { exports: { ...exports, ...follow(exports, api) }, loader: "object" };
      }),
  });
}
