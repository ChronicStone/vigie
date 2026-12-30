/**
 * Some addresses open a door: a link that resets a password, signs in, or lets a webhook write. Their secret is taken out
 * inside the app, from the events and from the steps of a trace, so that it never leaves it.
 */
import { ahead } from "./ahead.ts";

const KEPT = Symbol.for("vigie.secret-addresses.2");
const USUAL = ["token", "jwt", "secret", "signature", "sig", "password", "otp", "credential", "api[_-]?key", "(?:access|refresh|id|reset|auth|session|security|csrf)[_-]?token"];
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Also with something in front, `client_secret` or `X-Amz-Signature`, and as the field of a form, `user[password]`. Names of the app are what they are: `code` is not `country_code`. */
const secretNames = (names: readonly string[]) => new RegExp(`^(?:(?:[\\w.%[\\]-]{0,60}(?:[_.[-]|%5B))?(?:${USUAL.join("|")})(?:\\]|%5D)?${names.map((name) => `|${escaped(name)}`).join("")})$`, "i");

/** On the process: an app can hold this package twice, once for what follows its requests and once for a library of its own. */
const held = globalThis as { [KEPT]?: { names: RegExp; path?: RegExp } };
const kept = () => (held[KEPT] ??= { names: secretNames([]) });

/** `paths`: what the next part is a secret of, such as `webhooks` for `/webhooks/:token`. `names`: those of a query. */
export function secretAddresses({ paths = [], names = [] }: { paths?: readonly string[]; names?: readonly string[] }): void {
  // The pattern of a route, `/webhooks/:token`, says nothing.
  const path = paths.length ? new RegExp(`(?<=\\/(?:${paths.map((one) => escaped(one.replace(/^\/|\/\*?$/g, ""))).join("|")})\\/)(?!:)[^/?#&\\s"'\\\\]+`, "g") : undefined;
  held[KEPT] = { names: secretNames(names), ...(path ? { path } : {}) };
}

/** A name in a query and what it is given. A value may hold an address with a query of its own. */
const NAME = /[?&#]([^=&?#\s"'\\]{1,120})=/g;
/**
 * A secret, and an e-mail: whoever it is, under any name. What else a query holds is kept: the page and the filter are what
 * somebody needs to see the same again.
 */
function hideInQueries(text: string, names: RegExp): string {
  const [end, mail] = [ahead(text, /[&#\s"'\\]/g), ahead(text, /@|%40/gi)];
  let [out, done] = ["", 0];
  NAME.lastIndex = 0;
  for (let found = NAME.exec(text); found; found = NAME.exec(text)) {
    const from = NAME.lastIndex;
    const to = end(from);
    const isMail = found[0][0] !== "#" && mail(from) < to - 1;
    if (to === from || !(isMail || names.test(found[1]!))) continue;
    out += `${text.slice(done, from)}[REDACTED]`;
    done = NAME.lastIndex = to;
  }
  return done ? out + text.slice(done) : text;
}

export function withoutSecrets(text: string): string {
  const { names, path } = kept();
  const out = text.includes("=") ? hideInQueries(text, names) : text;
  return path && out.includes("/") ? out.replace(path, "[REDACTED]") : out;
}
