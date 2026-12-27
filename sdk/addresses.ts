/**
 * Some addresses open a door: a link that resets a password, signs in, or lets a webhook write. Their secret is taken out
 * inside the app, from the events and from the steps of a trace, so that it never leaves it.
 */
const KEPT = Symbol.for("vigie.secret-addresses");
const USUAL = ["token", "jwt", "secret", "signature", "sig", "password", "otp", "credential", "api[_-]?key", "(?:access|refresh|id|reset|auth|session|security|csrf)[_-]?token"];
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Also with something in front, `client_secret` or `X-Amz-Signature`, and as the field of a form, `user[password]`. Names of the app are what they are: `code` is not `country_code`. */
const inQuery = (names: readonly string[]) => new RegExp(`([?&#](?:(?:[\\w.%[\\]-]{0,60}(?:[_.[-]|%5B))?(?:${USUAL.join("|")})(?:\\]|%5D)?${names.map((name) => `|${escaped(name)}`).join("")})=)[^&#\\s"'\\\\]+`, "gi");

/** On the process: an app can hold this package twice, once for what follows its requests and once for a library of its own. */
const held = globalThis as { [KEPT]?: { query: RegExp; path?: RegExp } };
const kept = () => (held[KEPT] ??= { query: inQuery([]) });

/** `paths`: what the next part is a secret of, such as `webhooks` for `/webhooks/:token`. `names`: those of a query. */
export function secretAddresses({ paths = [], names = [] }: { paths?: readonly string[]; names?: readonly string[] }): void {
  // The pattern of a route, `/webhooks/:token`, says nothing.
  const path = paths.length ? new RegExp(`(?<=\\/(?:${paths.map((one) => escaped(one.replace(/^\/|\/\*?$/g, ""))).join("|")})\\/)(?!:)[^/?#&\\s"'\\\\]+`, "g") : undefined;
  held[KEPT] = { query: inQuery(names), ...(path ? { path } : {}) };
}

export function withoutSecrets(text: string): string {
  const { query, path } = kept();
  let out = text;
  if (out.includes("=")) out = out.replace(query, "$1[REDACTED]");
  if (path && out.includes("/")) out = out.replace(path, "[REDACTED]");
  return out;
}
