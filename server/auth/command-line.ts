import { type Database } from "bun:sqlite";
import { COMMAND_LINE_RIGHTS } from "../access/agents.ts";
import { COMMAND_LINE } from "./command-line-name.ts";
import { agentsSignIn, MCP_ADDRESS } from "./oauth.ts";

/**
 * `vigie login` on someone's machine. Every Vigie knows this program, so it never has to register. The browser comes
 * back to the machine it runs on, on whatever port was free.
 */
export function knowCommandLine(db: Database) {
  if (!agentsSignIn) return;
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO oauthClient (id, clientId, name, redirectUris, scopes, clientCredentialsScopes, tokenEndpointAuthMethod, applicationType, grantTypes, responseTypes, disabled, dpopBoundAccessTokens, createdAt, updatedAt)
     VALUES (?1, ?1, 'Vigie command line', '["http://127.0.0.1/callback"]', ?2, '[]', 'none', 'native', '["authorization_code","refresh_token"]', '["code"]', 0, 0, ?3, ?3)
     ON CONFLICT(clientId) DO UPDATE SET scopes = excluded.scopes, updatedAt = excluded.updatedAt WHERE scopes != excluded.scopes`,
  ).run(COMMAND_LINE, JSON.stringify(["offline_access", ...COMMAND_LINE_RIGHTS]), now);
  // Again when Vigie moves to another address.
  db.query("INSERT OR IGNORE INTO oauthClientResource (id, clientId, resourceId, createdAt) SELECT ?1 || ' ' || identifier, ?1, identifier, ?2 FROM oauthResource WHERE identifier = ?3").run(COMMAND_LINE, now, MCP_ADDRESS);
}
