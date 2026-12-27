/** Vigie never keeps a key of its own that somebody wrote in a log. */
import { beforeAll, expect, test } from "bun:test";
import { redactSecrets } from "../../server/lib/secrets.ts";
import { createToken, type TokenKind } from "../../server/state/tokens.ts";
import { newKey } from "../../server/triggers/sessions.ts";
import { owner, startAccounts } from "../support/new-server.ts";

beforeAll(startAccounts);
const masked = (key: string) => redactSecrets(`MCP server vigie configured with ${key} for the agent`);
test("the key of an agent that a trigger started", () => expect(masked(newKey().secret)).toBe("MCP server vigie configured with [REDACTED] for the agent"));
test.each(["ingest", "api", "mcp", "deploy"] satisfies TokenKind[])("a key made in Settings, to %s", (kind) => {
  const { secret } = createToken({ kind, name: "Shop", environment: "PRD" }, owner);
  expect(masked(secret)).not.toContain(secret);
});
