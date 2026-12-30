/**
 * What tells of each module that an app imports: on the thread of the app where Node.js can, and on its own by `module.register`.
 *
 * `import-in-the-middle` is installed beside us and is not in this folder: a copy of it passes by what another copy holds, so
 * Sentry and Vigie have to share one. CommonJS, since a loader such as tsx takes its address away from any other module that is required.
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createHook } from "import-in-the-middle/create-hook.mjs";

export { supportsSyncHooks } from "import-in-the-middle/supports-sync-hooks.mjs";
export const { initialize, load, resolve, applyOptions, resolveSync, loadSync } = createHook({ url: pathToFileURL(createRequire(__filename).resolve("import-in-the-middle/hook.mjs")).href });
