import { type start } from "./start.ts";

/** Where the browser part is, for the wrappers of the build. They are in the app, and it may be a file of its own. */
export const HERE = Symbol.for("vigie.page");
export type Page = NonNullable<ReturnType<typeof start>>;
/** Nothing when it is off, or when someone asked not to be followed. */
export const page = () => (globalThis as { [HERE]?: Page })[HERE];
