import { join } from "node:path";

/** What is used of Nitro 2, in Nuxt, and of Nitro 3, in the others: they agree on this. */
export type Nitro = {
  options: { tasks?: Record<string, { handler?: string }>; virtual: Record<string, string | (() => string)> };
  hooks: { hook(name: "build:before", run: () => void): unknown };
};
const OURS = "#vigie-task/";

/**
 * Each task of the app is found by its name in the options of Nitro: there, a file of ours that runs it takes its place.
 * `first`: what that file does before, or that it follows nothing. Asked when the file is written: as Nitro begins, a plugin of
 * Vite has read no setting yet.
 */
export function followTasks({ options, hooks }: Nitro, here: string, first: () => string | false = () => "") {
  hooks.hook("build:before", () => {
    for (const [name, task] of Object.entries(options.tasks ?? {})) {
      const { handler } = task;
      if (!handler || handler.startsWith(OURS)) continue;
      task.handler = `${OURS}${name}`;
      options.virtual[task.handler] = () => {
        const before = first();
        const read = `import * as own from ${JSON.stringify(handler)};`;
        if (before === false) return `${read}\nexport default own.default ?? own;`;
        return `${before}\n${read}\nimport { followed } from ${JSON.stringify(join(here, "nitro.js"))};\nexport default followed(${JSON.stringify(name)}, own.default ?? own);`;
      };
    }
  });
}

const APP = "#vigie-app";
/** Of Nitro 3, whose hooks run outside of the framework that answers: the whole of a request is one, from before its first hook. */
export function followApp({ options }: { options: Nitro["options"] & { plugins?: string[] } }, here: string, first: () => string | false) {
  (options.plugins ??= []).push(APP);
  options.virtual[APP] = () => {
    const before = first();
    if (before === false) return "export default () => {};";
    return `${before}\nimport { holding } from ${JSON.stringify(join(here, "server/fetch.js"))};\nexport default (app) => void (app.fetch = holding(app.fetch));`;
  };
}
