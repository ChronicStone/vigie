import { words } from "../known.ts";
import { type Answering, failed, hex, inside, join, now, once, rootOf, round, storage, tellStage } from "./request.ts";
import { builtin } from "./runtime.ts";

type Said = { key?: string; functionName?: string; middleware?: { name?: string; path?: string }; plugin?: { name?: string }; ssrContext?: { nuxt?: { $router?: { currentRoute?: { value?: { matched?: { path: string }[] } } } } }; error?: unknown };
type Open = { one: Answering; view: Answering; from: number; span: string; failed?: boolean };

/** `useFetch` makes a key of its own when nobody gave one. Of `customer-${id}` only what the code writes is said. */
function dataNamed({ key = "", functionName = "data" }: Said, called = functionName) {
  if (words.has(key)) return key.slice(0, 60);
  for (let end = Math.min(key.length, 60); end > 1; end--) if (/[^\p{L}\p{N}]/u.test(key[end - 1]!) && words.has(key.slice(0, end))) return `${key.slice(0, end)}#`;
  return called;
}
const lastOf = (path = "") => path.replace(/^.*[\\/]/, "").replace(/(\.global)?\.\w+$/, "");

/** What each channel of Nuxt is called here, and the least it must take to be said. */
const STAGES: Record<string, { name: (said: Said, called?: string) => string; least?: number }> = {
  "nuxt.render": { name: () => "render" },
  "nuxt.data": { name: (said, called) => `load ${dataNamed(said, called)}` },
  "nuxt.middleware": { name: ({ middleware }) => `middleware ${middleware?.name ?? lastOf(middleware?.path)}`, least: 1 },
  "nuxt.plugin": { name: ({ plugin }) => `plugin ${plugin?.name ?? ""}`.trim(), least: 5 },
  "nuxt.island": { name: () => "island" },
};

/** Nuxt says when each part begins and ends, by the way Node has for it. Off, it says nothing and this costs nothing. */
export function listenToNuxt() {
  const channels = builtin("node:diagnostics_channel");
  if (!channels || !storage || !once("nuxt")) return;
  for (const [channel, { name, least = 0 }] of Object.entries(STAGES)) {
    const open = new WeakMap<object, Open>();
    const start = channels.channel(`tracing:${channel}:start`);
    // What it calls while it goes on is its own.
    start.bindStore(storage, (said) => {
      const one = inside();
      if (!one) return one as never;
      join(rootOf(one));
      const span = hex(8);
      const view = Object.create(one, { within: { value: span }, called: { value: undefined, writable: true, configurable: true } }) as Answering;
      open.set(said as object, { one, view, from: now(), span });
      return view;
    });
    channels.subscribe(`tracing:${channel}:error`, (said) => {
      const known = open.get(said as object);
      if (known) known.failed = true;
      if (known && channel === "nuxt.render") {
        const { error } = said as Said & { error?: { statusCode?: number } };
        if ((error?.statusCode ?? 500) > 499) failed(known.one, error);
      }
    });
    channels.subscribe(`tracing:${channel}:asyncEnd`, (said) => {
      const known = open.get(said as object);
      if (!known) return;
      const { one, view, from, span } = known;
      const [root, ms] = [rootOf(one), round(now() - from)];
      const what = name(said as Said, view.called);
      if (ms >= least) tellStage(one, { name: what, from, span, parent: one.within, failed: known.failed });
      if (channel === "nuxt.data") root.loaders.push({ name: what.slice("load ".length), ms });
      if (channel !== "nuxt.render") return;
      root.isPage = true;
      root.facts["ssr.renderMs"] = ms;
      root.route ??= (said as Said).ssrContext?.nuxt?.$router?.currentRoute?.value?.matched?.at(-1)?.path.replaceAll("()", "");
    });
  }
}
