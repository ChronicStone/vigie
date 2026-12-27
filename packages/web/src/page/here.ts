import { type start } from "./start.ts";

/** Where the browser part is, for the wrappers of the build. They are in the app, and it is a file of its own. */
export const HERE = Symbol.for("vigie.page");
type Told = NonNullable<ReturnType<typeof start>>;
/** What it is told is kept until that file is there, so nothing is answered but when a hydration ends. */
export type Page = { [Name in keyof Told]: Told[Name] extends (...args: infer Args) => unknown ? (...args: Args) => () => void : never };
/** Nothing when it is off, or when someone asked not to be followed. */
export const page = () => (globalThis as { [HERE]?: Page })[HERE];
