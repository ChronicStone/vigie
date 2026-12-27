import { APIError } from "better-auth/api";
import { hashPassword, verifyPassword } from "better-auth/crypto";

/**
 * Checking a password takes 32 MB for a twentieth of a second, on purpose, and anyone can ask for it. A dozen at once are
 * more memory than a small server has, and it stops with everything apps were sending. So two at a time, and the others wait.
 */
const AT_ONCE = 2;
/** Some seconds of them. Past that, whoever comes is told to try again. */
const MOST_WAITING = 100;

let running = 0;
const waiting: (() => void)[] = [];

export async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) {
    if (waiting.length >= MOST_WAITING) throw new APIError("TOO_MANY_REQUESTS", { message: "Many people are signing in at once. Try again in a few seconds." });
    // Whoever ends gives its place to the next, so the count stays.
    await new Promise<void>((begin) => waiting.push(begin));
  } else running++;
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

export const passwords = {
  hash: (password: string) => inTurn(() => hashPassword(password)),
  verify: (asked: { hash: string; password: string }) => inTurn(() => verifyPassword(asked)),
};
