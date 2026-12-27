import { forgetTimes } from "../kit/index.ts";

/** Where the finder keeps what was opened last. */
export const FOUND = "vigie.found.4";
/** How one signs in here is of this Vigie, whoever comes. */
const DOOR = "the door";

/** Whoever was signed in has left: the names of what they opened, customers among them, are not for the next one at this machine. */
export function forgetWhoWasHere() {
  forgetTimes([`plan ${DOOR}`]);
  try { localStorage.removeItem(FOUND); } catch { /* A private window kept nothing. */ }
}
