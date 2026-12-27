import { AsyncLocalStorage } from "node:async_hooks";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins/jwt";
import { COMMAND_LINE_RIGHTS, isConnected } from "../access/agents.ts";
import { config } from "../config.ts";
import { authDb } from "../state/auth-db.ts";

/**
 * How an agent signs in: its program opens the browser, the person chooses on `/connect`, and the program gets a token
 * for `/mcp` alone. The token only names the connection. What the agent may do is read from it on every request.
 */
const base = new URL(config.publicUrl);
const ISSUER = `${base.origin}/api/auth`;
export const MCP_ADDRESS = `${base.origin}/mcp`;

/** Browsers and agents refuse to send tokens in the clear. Without HTTPS, an agent uses a token made in the settings. */
export const agentsSignIn = config.mode === "server" && (base.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname));

/**
 * What a 401 on `/mcp` tells the agent: where to read how to sign in, and what to ask for. Most agents ask for these words
 * and no other. Without the second one they get nothing to renew their five minutes with, and the person is asked again.
 */
export const SIGN_IN_HERE = agentsSignIn ? `Bearer resource_metadata="${base.origin}/.well-known/oauth-protected-resource/mcp", scope="telemetry:read offline_access"` : "Bearer";

const MINUTE = 60;
const DAY = 86_400;
const CONNECTION = "vigie:connection";

/** The connection the person has just agreed to, while its code is being made. */
const agreed = new AsyncLocalStorage<string>();
export const whileAgreeing = <T>(connectionId: string, run: () => T): T => agreed.run(connectionId, run);

/** Says no to a token whose connection has ended, so the program asks the person again instead of trying forever. */
function connectionClaim({ referenceId }: { referenceId?: string }) {
  if (!referenceId || !isConnected(authDb, referenceId)) throw new APIError("BAD_REQUEST", { error: "invalid_grant", error_description: "This agent is no longer connected." });
  return { [CONNECTION]: referenceId };
}

const provider = mcp({
  resource: MCP_ADDRESS,
  // After a # the request reaches the page as Vigie signed it: no router puts it in another order, no proxy logs it.
  loginPage: "/login#",
  consentPage: "/connect#",
  scopes: ["offline_access", ...COMMAND_LINE_RIGHTS],
  // The smallest useful set. A program that wants more asks for it, and the person sees that it did.
  advertisedMetadata: { scopes_supported: ["offline_access", "telemetry:read"] },
  grantTypes: ["authorization_code", "refresh_token"],
  accessTokenExpiresIn: 5 * MINUTE,
  refreshTokenExpiresIn: 90 * DAY,
  allowDynamicClientRegistration: config.auth.agentsRegister,
  allowUnauthenticatedClientRegistration: config.auth.agentsRegister,
  // For `signInRequest`, on the server only: its address is no entrance.
  allowPublicClientPrelogin: true,
  // No reference outside `whileAgreeing`, so an earlier yes is never reused and the person is always asked.
  postLogin: { page: "/connect#", shouldRedirect: () => false, consentReferenceId: () => agreed.getStore() },
  customAccessTokenClaims: connectionClaim,
});

const plugins = [
  jwt({ disableSettingJwtHeader: true, jwt: { issuer: ISSUER, audience: MCP_ADDRESS } }),
  provider,
  // Most agents publish who they are at an address. Vigie reads it, and refuses private addresses.
  cimd({ metadataProfile: "mcp-2026-07-28", fetchClientMetadataResource }),
];
export const agentSignIn = agentsSignIn ? plugins : [];

/** Which program holds a token, and for which connection. */
export function holderOf(claims: Record<string, unknown> | null) {
  const connection = claims?.[CONNECTION];
  const client = claims?.azp;
  return typeof connection === "string" && typeof client === "string" ? { connection, client } : null;
}
