import { isIP } from "node:net";
import { config } from "../config.ts";

const own = new URL(config.publicUrl);
/** Names no website can take, so a page that reaches one of them was opened on purpose. */
const isPrivateName = (host: string) => !host.includes(".") || isIP(host.replace(/^\[|\]$/g, "")) !== 0 || /\.(localhost|local|internal|test)$/.test(host);

/**
 * Whether the address belongs to this Vigie. Local mode has no sign-in: there, a website whose name was made to point at
 * this machine would otherwise read everything.
 */
export function isOurAddress(request: Request) {
  const { hostname } = new URL(request.url);
  return config.mode === "server" || hostname === own.hostname || isPrivateName(hostname);
}

/** Whether another website made the browser send this. Programs name no website. */
export function isFromAnotherSite(request: Request) {
  const origin = request.headers.get("origin");
  return origin !== null && origin !== own.origin && !(config.mode === "local" && origin === new URL(request.url).origin);
}
