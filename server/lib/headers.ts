import { config } from "../config.ts";

const policy = (nonce: string, formTo = "") =>
  [
    "default-src 'self'",
    `script-src 'self'${nonce && ` 'nonce-${nonce}'`}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    `form-action 'self'${formTo && ` ${formTo}`}`,
  ].join("; ");

const ALWAYS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  ...(config.publicUrl.startsWith("https://") && { "strict-transport-security": "max-age=31536000; includeSubDomains" }),
};

/** Carries a page's nonce from `withNonce` to `secure`, and never leaves the server. */
const NONCE = "x-vigie-csp-nonce";

/** Start streams small inline scripts into its HTML. A nonce per answer allows exactly those, and nothing injected later. */
export function withNonce(page: Response) {
  if (!page.headers.get("content-type")?.includes("text/html")) return page;
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const rewritten = new HTMLRewriter().on("script", { element: (element) => void element.setAttribute("nonce", nonce) }).transform(page);
  rewritten.headers.set(NONCE, nonce);
  return rewritten;
}

/**
 * What a component of the team's own is drawn in. The sandbox gives it no address, so it reads no page and no cookie of
 * Vigie, and it can call nobody: all it has is what its page gives it. Only a page of this Vigie may hold it.
 */
const FRAME = ["default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "img-src data:", "font-src data:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'", "sandbox allow-scripts"].join("; ");
const FRAMED = "x-vigie-framed";
export const framed = (page: string) => new Response(page, { headers: { "content-type": "text/html; charset=utf-8", [FRAMED]: "1" } });

/** Carries the one other site that a page may send its form to, and never leaves the server. */
const FORM_TO = "x-vigie-form-to";
const HTML = /[&<>"']/g;
const written = (text: string) => text.replace(HTML, (character) => `&#${character.charCodeAt(0)};`);
/** A page that sends one form to another site at once. It has a button too, for a browser that runs no script. */
export function formPage(to: string, fields: Record<string, string>, says: string) {
  const inputs = Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${written(name)}" value="${written(value)}">`).join("");
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${written(says)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif}button{font:inherit;padding:8px 14px}</style><form method="post" action="${written(to)}">${inputs}<button>${written(says)}</button></form><script>document.forms[0].submit()</script></html>`;
  return withNonce(new Response(page, { headers: { "content-type": "text/html; charset=utf-8", [FORM_TO]: new URL(to).origin } }));
}

/** Every answer of the server goes through here, once, on its way out. */
export function secure(response: Response) {
  const { headers } = response;
  for (const [name, value] of Object.entries(ALWAYS)) headers.set(name, value);
  const inFrame = headers.has(FRAMED);
  headers.set("content-security-policy", inFrame ? FRAME : policy(headers.get(NONCE) ?? "", headers.get(FORM_TO) ?? ""));
  if (inFrame) headers.set("x-frame-options", "SAMEORIGIN");
  headers.delete(FRAMED);
  headers.delete(FORM_TO);
  headers.delete(NONCE);
  // What someone may read is theirs: neither a proxy nor a shared browser keeps it. Files of the app say otherwise themselves.
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  return response;
}
