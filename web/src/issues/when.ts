import { at, count, length, share } from "@web/lib/say.ts";

/** The words of lib/say.ts under the names these pages had. They take them from there at their pass, then this file goes. */
export { count, length as lasted, share as percent };
export const when = (time: number, now?: number) => at(time, "short", now);
export const exactly = (time: number, now?: number) => at(time, "full", now);
