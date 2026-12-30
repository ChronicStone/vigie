/** As Sentry registers it: something else that is told of each module that is imported. */
import { register } from "node:module";
import { Hook } from "import-in-the-middle";

register("import-in-the-middle/hook.mjs", import.meta.url);
new Hook(["express"], () => console.error("theirs is told of express"));
