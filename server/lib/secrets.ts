import { withoutValues } from "../../sdk/queries.ts";

/**
 * Finds credentials written inside text. Every detector reads a text in time that grows with its length alone.
 * `replaceJwts`, `redactEmails`, the provider key list, the bearer rule and the Luhn check come from Loglane
 * (packages/receptors/processor/rules.ts), MIT, © 2026 Coreplane. See THIRD_PARTY_NOTICES.md.
 */
function luhn(digits: string) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48;
    if (double && (digit *= 2) > 9) digit -= 9;
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** `eyJ` can start again at every hyphen of a run. When the first start in a run is not a token, no later one is. */
function replaceJwts(text: string) {
  const start = /\beyJ/g;
  // What it says about a person is in the first two parts, so one that was cut before its signature counts too.
  const token = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/y;
  const run = /[A-Za-z0-9_-]*/y;
  let out = "";
  let done = 0;
  for (let found = start.exec(text); found; found = start.exec(text)) {
    token.lastIndex = run.lastIndex = found.index;
    if (token.test(text)) {
      out += `${text.slice(done, found.index)}[REDACTED]`;
      done = start.lastIndex = token.lastIndex;
    } else {
      run.test(text);
      start.lastIndex = run.lastIndex;
    }
  }
  return done ? out + text.slice(done) : text;
}

const PROVIDER_KEY = /\b(?:AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|[sr]k_(?:live|test)_[0-9A-Za-z]{16,}|whsec_[0-9A-Za-z+/]{16,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abposr]-[A-Za-z0-9-]{10,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|glpat-[A-Za-z0-9_-]{20,}|cfat_[A-Za-z0-9_-]{20,}|v[kamd]_[A-Za-z0-9_-]{32}|vs_[0-9a-f]{48})(?![A-Za-z0-9])/g;
/** Other services whose keys begin in a way nothing else does. */
const MORE_KEYS =
  /(?<![A-Za-z0-9])(?:SG\.[\w-]{16,}\.[\w-]{16,}|npm_[A-Za-z0-9]{30,}|pypi-[\w-]{30,}|hf_[A-Za-z0-9]{30,}|xapp-\d-[A-Za-z0-9-]{10,}|do[opr]_v1_[A-Za-z0-9]{20,}|shp(?:at|ca|pa|ss)_[A-Za-z0-9]{20,}|ya29\.[\w-]{20,}|1\/\/0[\w-]{20,}|GOCSPX-[\w-]{20,}|re_(?=[A-Za-z_]{0,40}\d)(?:[A-Za-z0-9]{6,12}_)?[A-Za-z0-9]{16,}|lin_(?:api|oauth)_[A-Za-z0-9]{20,}|hv[sb]\.[\w-]{20,}|sntry[su]_[\w+/=-]{20,}|dckr_pat_[\w-]{20,}|gl(?:sa|c)_[\w+/=-]{20,}|gsk_[A-Za-z0-9]{20,}|AGE-SECRET-KEY-1[A-Za-z0-9]{20,}|AccountKey=[A-Za-z0-9+/]{20,}={0,2})/g;
/** An address that lets whoever has it write to a channel, and the key of a Telegram bot. */
const HOOK = /(hooks\.slack\.com\/(?:services|workflows)\/|discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{1,30}\/)[\w/-]{8,300}|(?<!\d)(\d{8,12}:)AA[\w-]{30,60}/g;
const BEARER = /\b(Bearer|Basic)(?:\s|\\+(?:[nrt]|u00(?:0[9ad]|20)))+[A-Za-z0-9._~+/=-]{8,}/gi;
/** The authorization header with a scheme of its own, or none. `authorization: missing` has no digit and stays. */
const AUTHORIZATION = /(\bauthorization\\{0,15}["']?\s{0,3}[:=]\s{0,3}\\{0,15}["']?(?:[A-Za-z][\w-]{1,20}\s{1,3})?)(?=[A-Za-z._~+/=-]{0,200}\d)[\w.~+/=-]{12,}/gi;
/** A key may begin with lines that say how it was locked: `Proc-Type: 4,ENCRYPTED`. */
const PRIVATE_KEY = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:[\s\\nr]{0,10}[A-Z][A-Za-z-]{2,20}: [^\r\n\\]{0,200}){0,6}[A-Za-z0-9+/=\s\\]*(?:-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----)?/g;
/** `postgres://app:hunter2@db/app`: the user stays, since it says which account was used. */
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@"']{0,200}:)[^\s/"']{1,500}(?=@)/gi;
/** People forget to encode a `/` in the password of a database. `redis://cache:6379/0` has a port there. */
const DATABASE_PASSWORD = /(\b(?:postgres(?:ql)?|mysql|mariadb|rediss?|mongodb(?:\+srv)?|amqps?|clickhouse|sqlserver):\/\/[^\s:/@"']{0,200}:)(?!\d{1,5}[/?])[^\s"']{1,500}(?=@)/gi;
/** A quoted value, up to its own closing quote, also inside JSON that is itself quoted, where each level doubles the backslashes. A text cut before the end is masked to the end. */
export const quoted = (first: number) => `(\\\\{0,15})(["'])(?:(?!(?<!\\\\)\\${first}\\${first + 1})[\\s\\S]){1,20000}(?:\\${first}\\${first + 1})?`;
/** What is said about a secret, such as `passwordChangedAt` or `token_type`, is not the secret. */
export const ABOUT_IT = /[._-](?:count|type|limit|usage|length|status|date|at|in|on|expir[a-z]{1,10})$/;
/** `newPassword`, `OTPCode` and `api-key` as words apart: `new_password`, `otp_code`, `api-key`. */
export const inWords = (name: string) => name.replace(/([a-z0-9])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$1$2_").toLowerCase();
/** `password=…`, `"userPassword": "…"`, `client_secret: …`, `passwordConfirmation=…`. The name stays and the value goes. */
const ASSIGNED = new RegExp(
  `((?<![A-Za-z0-9])[A-Za-z0-9_-]{0,40}(?:password|passwd|pwd|passphrase|passcode|secret|(?:api|private|access|encryption|signing)[_-]?key|code[_-]?verifier|(?:access|refresh|auth|session|id|client|security)[_-]?token|signature)([A-Za-z0-9_-]{0,30})\\\\{0,15}["']?(?:\\]|%5D)?\\s{0,9}(?:=>|[=:])\\s{0,9}(?:[|>][+-]?(?:\\s|\\\\{1,15}n){1,9})?)(?:${quoted(3)}|([^\\s"'&,;)}\\]]{1,2000}))`,
  "gi",
);
const WORDS = "password|passwd|passphrase|passcode|secret|api[_-]?key|private[_-]?key|access[_-]?key|(?:access|refresh|auth|session|id|client|security|reset)[_-]?token";
/** The same names where no `=` follows them: `<password>…</password>`, `--password …`, `PASSWORD '…'` and `IDENTIFIED BY '…'` in SQL, `token%3D…` in an address inside an address. */
const IN_TAGS = new RegExp(`(<(?:[\\w-]{1,30}:)?[\\w-]{0,30}(?:${WORDS}|token)>)[^<]{1,2000}`, "gi");
const AFTER_OPTION = new RegExp(`(\\s--[\\w-]{0,30}(?:${WORDS}|token)\\s{1,3})(?:\\\\{0,15}"[^"]{1,500}"?|'[^']{1,500}'?|(?!-)[^\\s"']{1,500})`, "gi");
const IN_STATEMENT = /(\b(?:password|identified\s{1,3}(?:with\s{1,3}\w{1,40}\s{1,3})?by)\s{1,3})'(?:[^'\\]|''|\\[\s\S]){1,500}'?/gi;
const ENCODED = new RegExp(`((?:${WORDS}|token)%(?:25){0,4}3D)(?:(?!%(?:25){0,4}26)[^\\s"'&]){1,2000}`, "gi");
/** `Key (token)=(…) already exists`, as Postgres says it. */
const IN_KEY = new RegExp(`(\\bKey \\([^)]{0,200}(?:${WORDS}|token)[^)]{0,200}\\)=\\()[^)]{1,2000}`, "gi");
/** `token` followed by what can only be one: long, with letters and digits. */
const A_TOKEN = /(\btoken\s{0,3}[=:]\s{0,3}\\{0,15}["']?)(?=[a-z._~+/-]{0,200}\d)(?=[\d._~+/-]{0,200}[a-z])[\w.~+/=-]{16,}/gi;
/** The names servers give to the cookie of a session. */
const SESSION = /(\b(?:connect\.sid|PHPSESSID|JSESSIONID|ASP\.NET_SessionId|laravel_session|sessionid|__(?:Secure|Host)-[\w.-]{1,60})=)[^\s;,"'&]{8,4000}/gi;
/** Headers in a list, name after name: `["x-api-key","…"]`. After the name of a header, the name of another one is no secret. */
const IN_LIST = /("(?:(?:proxy-)?authorization|(?:set-)?cookie|x-(?:api-key|auth-token|access-token|csrf-token))\\{0,15}"\s{0,3},\s{0,3}\\{0,15}")(?=[^"\\]{0,200}[\d=])[^"\\]{6,8000}/gi;
/** A list or an object under such a name: `"passwords":["…"]`, `"credentials":{"user":"…"}`. */
const LISTED = new RegExp(`((\\\\{0,15}")(?:[A-Za-z0-9]{1,30}[_.-]?)?(?:passwords?|secrets?|api[_-]?keys?|(?:access|refresh|auth|api|reset)[_-]?tokens|(?:backup|recovery)[_-]?codes|(?:set-)?cookies?|credentials?)\\\\{0,15}"\\s{0,3}:\\s{0,3})(?:\\[\\s{0,9}(?:\\\\{0,15}"|\\d)[^\\]]{0,8000}\\]?|\\{\\s{0,9}\\\\{0,15}"[^{}]{0,8000}\\}?)`, "gi");
/** Words that mean nothing alone, `token: missing`, and hold a secret as a key of JSON. */
const QUOTED = new RegExp(`("(?:[A-Za-z0-9]{1,30}[_.-]?)?(?:token|authorization|(?:set-)?cookie|jwt|passcode|otp|otp_?code|cvv|cvc|credentials?)\\\\{0,15}"\\s{0,3}:\\s{0,3})(?:${quoted(2)}|\\d{3,20})`, "gi");
const IN_ADDRESS = /([?&](?:token|jwt|sig|auth|otp|pass)=)[^\s&#"']{1,2000}|([?&]code=)(?=[^\s&#"']{0,200}\d)[^\s&#"']{16,2000}/gi;
const COOKIES = /(\b(?:set-)?cookie\s?:\s{0,3})[^\s=;:"']{1,200}=[^\r\n"']{1,4000}/gi;
const COMMAND_USER = /(\s(?:-u|--user)[ =]["']?[^\s:"']{1,200}:)[^\s"']{1,200}/g;

/** Each cheap test skips the search it stands for: most text holds none of these. */
export function redactSecrets(text: string, found?: () => void) {
  let out = text;
  if (out.includes("eyJ")) out = replaceJwts(out);
  if (out.includes("-----BEGIN")) out = out.replace(PRIVATE_KEY, "[REDACTED]");
  if (/bearer|basic/i.test(out)) out = out.replace(BEARER, "$1 [REDACTED]");
  if (/authorization/i.test(out)) out = out.replace(AUTHORIZATION, "$1[REDACTED]").replace(IN_LIST, "$1[REDACTED]");
  else if (/"(?:x-|cookie|set-cookie)/i.test(out)) out = out.replace(IN_LIST, "$1[REDACTED]");
  out = out.replace(PROVIDER_KEY, "[REDACTED]").replace(MORE_KEYS, "[REDACTED]");
  if (/hooks\.slack|discord|:AA/.test(out)) out = out.replace(HOOK, (_, address = "", bot = "") => `${address}${bot}[REDACTED]`);
  if (out.includes("://")) out = out.replace(DATABASE_PASSWORD, "$1[REDACTED]").replace(URL_PASSWORD, "$1[REDACTED]");
  if (/pass|secret|key|token|identified/i.test(out)) {
    if (out.includes(">")) out = out.replace(IN_TAGS, "$1[REDACTED]");
    if (out.includes(" --")) out = out.replace(AFTER_OPTION, "$1[REDACTED]");
    if (out.includes("'")) out = out.replace(IN_STATEMENT, "$1'[REDACTED]'");
    if (out.includes("3D")) out = out.replace(ENCODED, "$1[REDACTED]");
    if (out.includes("Key (")) out = out.replace(IN_KEY, "$1[REDACTED]");
  }
  if (out.includes(":") || out.includes("=")) {
    out = out.replace(ASSIGNED, (match, name: string, more: string, escape: string | undefined, quote: string, bare: string | undefined) => {
      if (more && (!/^[A-Z0-9_-]/.test(more) || ABOUT_IT.test(inWords(`_${more}`)))) return match;
      if (match.includes("[REDACTED]") || (bare && /^(?:null|undefined|true|false|required|missing|\*+)$/.test(bare))) return match;
      const around = bare === undefined ? `${escape}${quote}` : /"\s{0,3}:\s{0,3}$/.test(name) ? '"' : "";
      return `${name}${around}[REDACTED]${around}`;
    });
    if (/pass|secret|key|token|code|cookie|credential/i.test(out)) out = out.replace(LISTED, "$1$2[REDACTED]$2");
    if (/sess|connect\.sid|__(?:secure|host)-/i.test(out)) out = out.replace(SESSION, "$1[REDACTED]");
    if (/token|authorization|cookie|jwt|passcode|otp|cvv|cvc|credential|sig=|auth=|pass=|code=/i.test(out)) {
      out = out.replace(QUOTED, (_, name: string, escape = "", quote = '"') => `${name}${escape}${quote}[REDACTED]${escape}${quote}`).replace(IN_ADDRESS, (_, name = "", code = "") => `${name}${code}[REDACTED]`).replace(A_TOKEN, "$1[REDACTED]").replace(COOKIES, "$1[REDACTED]");
    }
    if (out.includes(" -")) out = out.replace(COMMAND_USER, "$1[REDACTED]");
  }
  if (out !== text) found?.();
  return out;
}

/** `SqliteError: insert into "users" … - no such column: card`, as Knex and all that is built on it writes it. */
const BY_KNEX = /^(?:[\w.$ ]{1,80}: )?(?:select\s[\s\S]*?\sfrom\s|insert\s+(?:ignore\s+)?into\s|replace\s+into\s|update\s[\s\S]*?\sset\s|delete\s+from\s|with\s[\s\S]*?\sas\s*\(|call\s+[\w."`]+\()/i;
/** `Failed query: insert into "users" … values ($1)`, and a line below it all that was in it, as Drizzle writes it. */
const BY_DRIZZLE = /^(?:[\w.$ ]{1,80}: )?Failed query: /;
const VALUE = /'(?:[^'\\]|''|\\[\s\S])*(?:'|$)|(?<![\w"`.$?])-?\d+(?:\.\d+)?(?![\w"`.])/g;
/** Where the stack begins, or -1. Each blank part is read once, however long. */
function stackIn(text: string) {
  for (const blank of text.matchAll(/\n\s+/g)) if (text.startsWith("at ", blank.index + blank[0].length)) return blank.index;
  return -1;
}
/** The client of a database writes the query in its error with the values in it: who signed up, with which address. The query stays. */
/** A statement that writes a secret among other values does not say which one it is, so all of them go. */
const WRITES_SECRET = new RegExp(`(?:^|: |")\\s{0,9}(?:insert|replace)\\s{1,9}(?:ignore\\s{1,9})?into\\s[^()]{1,400}\\([^)]{0,4000}(?:${WORDS}|token)[^)]{0,4000}\\)\\s*values\\s*(?=\\()`, "i");
export function redactQueries(text: string, found?: () => void) {
  return ownQueries(withoutValues(text, found), found);
}
function ownQueries(text: string, found?: () => void) {
  const into = WRITES_SECRET.exec(text);
  if (into) {
    const at = into.index + into[0].length;
    const values = text.slice(at);
    const out = values.replace(VALUE, "?");
    if (out !== values) found?.();
    return text.slice(0, at) + out;
  }
  const knex = !BY_DRIZZLE.test(text);
  if (knex && !BY_KNEX.test(text)) return text;
  const stack = stackIn(text);
  const end = stack < 0 ? text.length : stack;
  const said = text.slice(0, end);
  const reason = knex ? said.lastIndexOf(" - ") : said.indexOf("\nparams: ");
  if (reason < 0) return text;
  const query = said.slice(0, reason);
  const out = knex ? `${query.replace(VALUE, "?")}${said.slice(reason)}` : `${query}\nparams: ${/^\nparams: \s*$/.test(said.slice(reason)) ? "" : "[REDACTED]"}`;
  if (out === said) return text;
  found?.();
  return out + text.slice(end);
}

/** In an address, `=` is written `%3D` and ends a word like any other. `+`, `-`, `.` and `_` belong to it. */
const ENDS = /%(?:25){0,4}(?!2[5BDE]|5F)[2-7][0-9A-F]/gi;
/** Found by the @, or by `%40` as an address writes it, then read backwards: a long word without one is never read from each of its letters. */
export function redactEmails(text: string, found?: () => void) {
  if (!text.includes("@") && !text.includes("%") && !text.includes("\\u0040")) return text;
  const domain = /(@|%(?:25){0,4}40|\\{1,3}u0040)((?:[\p{L}\p{N}.-]|%(?:25){0,4}[89A-F][0-9A-F]){1,253}\.\p{L}{2,63})/gu;
  let out = "";
  let done = 0;
  for (let at = domain.exec(text); at; at = domain.exec(text)) {
    let start = at.index;
    while (start > done && /[\p{L}\p{N}._%+-]/u.test(text[start - 1]!)) start--;
    const word = text.slice(start, at.index);
    const last = word.includes("%") ? [...word.matchAll(ENDS)].at(-1) : undefined;
    if (last) start += last.index + last[0].length;
    if (start === at.index) continue;
    // Half of `%C3` alone would break the address for whoever reads it.
    out += `${text.slice(done, start)}${text[start] === "%" ? "" : text[start]}***${at[1]}${at[2]}`;
    done = domain.lastIndex;
    found?.();
  }
  return done ? out + text.slice(done) : text;
}

/** How card numbers begin, for the networks in use. Without this, one time in ten a date in milliseconds reads as a card. */
const ISSUER = /^(?:4|5[0-8]|6|2[2-7]|3[0-9]|81)/;
const isCard = (digits: string) => digits.length >= 13 && digits.length <= 19 && ISSUER.test(digits) && luhn(digits);
const RUN = /(?<!\d\.?)\d(?:[ -]?\d){12,}(?!\d)/g;

/** An id that has more digits than letters is no card: its last groups are `7000-8000-000000000001`. */
const UUID = /(?<![0-9a-f])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![0-9a-f])/gi;
export function redactCards(text: string, found?: () => void) {
  if (text.search(RUN) < 0) return text;
  let out = "";
  let done = 0;
  for (const { 0: id, index } of text.matchAll(UUID)) {
    out += cardsIn(text.slice(done, index), found) + id;
    done = index + id.length;
  }
  return out + cardsIn(text.slice(done), found);
}
/** Only numbers that pass the card checksum. A card is looked for among whole groups, since a date may follow it: `4242 4242 4242 4242 12/27`. */
const cardsIn = (text: string, found?: () => void) =>
  text.replace(RUN, (run) => {
    const parts = run.split(/([ -])/);
    let changed = false;
    for (let from = 0; from < parts.length; from += 2) {
      let digits = "";
      for (let to = from; to < parts.length && digits.length < 19; to += 2) {
        digits += parts[to];
        if (!isCard(digits)) continue;
        parts.splice(from, to - from + 1, "[CARD]");
        changed = true;
        found?.();
        break;
      }
    }
    return changed ? parts.join("") : run;
  });
