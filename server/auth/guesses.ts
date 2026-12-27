import { type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { authDb } from "../state/auth-db.ts";
import { serverSecret } from "./secret.ts";
import { arrivalAt } from "./sign-ins.ts";

/**
 * The library counts tries by address, and someone who guesses can come from hundreds of them. So wrong passwords are
 * counted by account too. Someone who once signed in with this browser has a count of their own: whoever guesses cannot
 * keep them out.
 */
const MOST = 10;
const WINDOW = 15 * 60_000;
/** Everyone has a place among these, so guessing at millions of accounts takes no more memory. */
const PLACES = 1 << 16;

export class Guesses {
  readonly #most: number;
  readonly #window: number;
  readonly #seed = crypto.getRandomValues(new BigUint64Array(1))[0]!;
  readonly #tries = new Uint8Array(PLACES);
  readonly #since = new Float64Array(PLACES);
  constructor(most = MOST, window = WINDOW) {
    this.#most = most;
    this.#window = window;
  }
  readonly #placeOf = (who: string) => Number(Bun.hash.wyhash(who, this.#seed) % BigInt(PLACES));

  /** Counts a try before its password is looked at, so that many at once are not all let through. Says how many seconds are left to wait, or 0. */
  try(who: string, now = Date.now()) {
    const place = this.#placeOf(who);
    if (now - this.#since[place]! >= this.#window) {
      this.#since[place] = now;
      this.#tries[place] = 0;
    }
    if (this.#tries[place]! >= this.#most) return Math.ceil((this.#since[place]! + this.#window - now) / 1000);
    this.#tries[place]!++;
    return 0;
  }
  forget(who: string) {
    this.#tries[this.#placeOf(who)] = 0;
  }
}

/** Apart, so that no number of strangers takes the places of those who belong here. */
const [strangers, browsers, inside] = [new Guesses(), new Guesses(), new Guesses()];
type Counted = { by: Guesses; who: string };

const SIGN_IN = "/sign-in/email";
const COOKIE = "known";
const A_YEAR = 365 * 86_400;
/** As the library reads one. What it refuses unread is not a guess. */
const address = z.email().transform((email) => email.toLowerCase());
const emailOf = (body: unknown) => address.safeParse((body as { email?: unknown } | undefined)?.email).data;

/** The library signs its cookies with the secret itself, some around words that a visitor chose. This one has a key of its own, so none of those passes for it. */
const KEY = createHmac("sha256", serverSecret()).update("vigie: a browser that signed in before").digest();
/** The password is a part of it: a new one ends every cookie made before. */
function signed(browser: string, email: string) {
  const kept = authDb.query<{ password: string | null }, [string]>("SELECT a.password FROM user u JOIN account a ON a.userId = u.id AND a.providerId = 'credential' WHERE u.email = ?").get(email);
  return createHmac("sha256", KEY).update(JSON.stringify([browser, email, kept?.password ?? ""])).digest();
}
const WRITTEN = /^([0-9a-f-]{36})\.([\w-]{43})$/;
/** The browser that wrote this cookie, when it signed in to this account before. */
function knownTo(email: string, cookie: string | null | undefined) {
  const [, browser, signature] = WRITTEN.exec(cookie ?? "") ?? [];
  return browser && signature && timingSafeEqual(Buffer.from(signature, "base64url"), signed(browser, email)) ? browser : null;
}

type Asked = { path?: string; body?: unknown; getCookie: (name: string) => string | null | undefined; context: { createAuthCookie: (name: string, options: { maxAge: number }) => { name: string } } };
/** Whose count a password goes to, or null when there is nothing to guess. */
async function counted(ctx: Asked): Promise<Counted | null> {
  if (ctx.path !== SIGN_IN) {
    // Someone with a session types a password again to change how they sign in. A session can be stolen.
    const session = await getSessionFromCtx(ctx as Parameters<typeof getSessionFromCtx>[0]).catch(() => null);
    return session && { by: inside, who: session.user.id };
  }
  const email = emailOf(ctx.body);
  if (!email) return null;
  const browser = knownTo(email, ctx.getCookie(ctx.context.createAuthCookie(COOKIE, { maxAge: A_YEAR }).name));
  return browser ? { by: browsers, who: browser } : { by: strangers, who: email };
}
/** Every address of the library that looks at a password somebody typed. One that does not must not be here: its success would clear the count. */
const CHECKS = new Set([SIGN_IN, "/verify-password", "/change-password", "/delete-user", "/two-factor/enable", "/two-factor/disable", "/two-factor/get-totp-uri", "/two-factor/generate-backup-codes"]);
const takesPassword = ({ path }: { path?: string }) => CHECKS.has(path ?? "");

/** Who chose a new password with this request, by the link they were sent. */
const chose = new WeakMap<Request, string>();
export const choseNewPassword = (email: string, request: Request | undefined) => void (request && chose.set(request, email));

/** Goes after two-factor in the list of plugins, which takes the session away until the code is right. */
export const guessLimit = {
  id: "vigie-guess-limit",
  hooks: {
    before: [
      {
        matcher: takesPassword,
        handler: createAuthMiddleware(async (ctx) => {
          const count = await counted(ctx);
          const wait = count?.by.try(count.who);
          // The same words whether the account exists or not.
          if (wait) throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_PASSWORDS", message: `Too many wrong passwords for this account. Try again in ${Math.ceil(wait / 60)} min.` }, { "x-retry-after": String(wait) });
        }),
      },
    ],
    after: [
      {
        matcher: takesPassword,
        handler: createAuthMiddleware(async (ctx) => {
          if (isAPIError(ctx.context.returned)) return;
          const count = await counted(ctx);
          count?.by.forget(count.who);
        }),
      },
      {
        // Whichever way they came in, and those whose new password has just ended the cookie they had.
        matcher: () => true,
        handler: createAuthMiddleware(async (ctx) => {
          const { newSession, session, returned } = ctx.context;
          // The library also makes a session new when it only writes it again. That proves nothing of who holds it.
          const cameIn = arrivalAt(ctx.path) && !(session && ctx.path.startsWith("/two-factor/")) ? newSession?.user.email : undefined;
          const changed = ctx.path === "/change-password" && !isAPIError(returned) ? session?.user.email : undefined;
          const email = cameIn ?? changed ?? (ctx.request && chose.get(ctx.request));
          if (!email) return;
          const cookie = ctx.context.createAuthCookie(COOKIE, { maxAge: A_YEAR });
          const browser = crypto.randomUUID();
          ctx.setCookie(cookie.name, `${browser}.${signed(browser, email).toString("base64url")}`, cookie.attributes);
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;
