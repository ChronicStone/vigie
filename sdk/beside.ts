/** Ours beside another OpenTelemetry in a process of Node.js: what follows a library, and what lets go of it. */
import module, { createRequire, isBuiltin, type LoadHookSync, type ResolveHookSync } from "node:module";
import { pathToFileURL } from "node:url";

type Called = (...given: never[]) => unknown;
type Wrap = (exports: object, name: string, wrapper: (original: never, name: string) => unknown) => unknown;
export type Instrumentation = {
  instrumentationName: string;
  _wrap?: Wrap;
  _unwrap?: (exports: object, name: string) => unknown;
  getConfig(): object;
  setConfig(config: object): void;
  setMeterProvider(provider: object): void;
  setLoggerProvider?(provider: object): void;
  disable(): void;
  _modules?: readonly { name: string }[];
};
type Include = (string | RegExp)[];
type Hooks = { supportsSyncHooks?(): boolean; createHook?(meta: { url: string }): { applyOptions(data: object): void; resolveSync: ResolveHookSync; loadSync: LoadHookSync } };
/**
 * Modules that the app imports are followed by this. Those that it requires need nothing. Only those that something here
 * follows: by itself it opens every file of the app, on another thread, and theirs does it once more on top of ours.
 */
export function followImports(instrumentations: readonly Instrumentation[], from: string): void {
  const names = [...new Set(instrumentations.flatMap(({ _modules = [] }) => _modules.map(({ name }) => name)))];
  const inFolder = (name: string) => new RegExp(`/node_modules/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`);
  const include = names.flatMap((name): Include => (isBuiltin(name) ? [name, `node:${name}`] : [inFolder(name)]));
  const data = include.length ? { include } : {};
  const own = createRequire(from);
  try {
    const { supportsSyncHooks, createHook } = own("import-in-the-middle/create-hook.mjs") as Hooks;
    if (supportsSyncHooks?.() && createHook) {
      // Not its own `register`, which works once in a process: theirs may ask for it later.
      const { applyOptions, resolveSync, loadSync } = createHook({ url: pathToFileURL(own.resolve("import-in-the-middle/hook.mjs")).href });
      applyOptions(data);
      // Not by its name above: an older Node has none, and would stop there.
      module.registerHooks({ resolve: resolveSync, load: loadSync });
      return;
    }
  } catch {}
  module.register(pathToFileURL(own.resolve("import-in-the-middle/hook.mjs")), { data });
}
/** What says something without a trace: how the process is, and what the app logs. */
const ASIDE = /instrumentation-(?:runtime-node|host-metrics|pino|winston|bunyan)$/;
export const isAside = ({ instrumentationName }: Instrumentation) => ASIDE.test(instrumentationName);

/** Ours in a library lets everything through once it is over. Theirs may stand on top of it by then, and taking ours out would take theirs too. */
export function lettingThrough(instrumentations: readonly Instrumentation[], isOver: () => boolean) {
  for (const each of instrumentations) {
    const wrap = each._wrap;
    if (!wrap || isAside(each)) continue;
    each._wrap = (exports, name, wrapper) =>
      wrap(exports, name, (original, as) => {
        const wrapped = wrapper(original, as);
        if (typeof wrapped !== "function" || typeof original !== "function") return wrapped;
        const now = () => (isOver() ? original : wrapped) as Called & (new () => object);
        const through: object = new Proxy(wrapped, {
          apply: (_, self, given) => Reflect.apply(now(), self, given),
          construct: (_, given, as) => Reflect.construct(now(), given, as === through ? now() : as) as object,
        });
        return through;
      });
  }
}

/** Nothing of ours says a request from here on. How the process is and what it logs still leaves, by providers that are ours alone. */
export function stopFollowing(instrumentations: readonly Instrumentation[], to: { metrics?: object; logs?: object }) {
  for (const each of instrumentations) {
    if (isAside(each)) {
      // Theirs says which trace a line is of, or does not.
      each.setConfig({ ...each.getConfig(), disableLogCorrelation: true });
      if (to.metrics) each.setMeterProvider(to.metrics);
      if (to.logs) each.setLoggerProvider?.(to.logs);
      continue;
    }
    each._unwrap = () => undefined;
    each.disable();
  }
}

export const BESIDE = "Something else follows the requests of this app already, and Vigie leaves them to it. Its own logs, jobs and metrics still arrive. To see the requests in both: https://vigie.chronicstone.dev/docs/install/beside";
