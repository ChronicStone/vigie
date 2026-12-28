/** Vigie never keeps a key of its own that somebody wrote in a log. */
import { beforeAll, expect, test } from "bun:test";
import { redactSecrets } from "../../server/lib/secrets.ts";
import { createToken, listTokens, tokenOf, type TokenKind } from "../../server/state/tokens.ts";
import { newKey } from "../../server/triggers/sessions.ts";
import { owner, startAccounts } from "../support/new-server.ts";

beforeAll(startAccounts);
const masked = (key: string) => redactSecrets(`MCP server vigie configured with ${key} for the agent`);
test("the key of an agent that a trigger started", () => expect(masked(newKey().secret)).toBe("MCP server vigie configured with [REDACTED] for the agent"));
test("a key is for an environment that is there, by any name it has", () => {
  const madeFor = (environment: string) => {
    const made = createToken({ kind: "ingest", name: "Shop", environment }, owner);
    return listTokens().find(({ id }) => id === made.id)?.environment;
  };
  expect(["PRD", "production", "Prod", "staging"].map(madeFor)).toEqual(["PRD", "PRD", "PRD", "STG"]);
  expect(() => madeFor("moon")).toThrow('There is no environment "moon" here.');
});
test("who may not make a key in a project learns nothing of its environments", () => {
  const reader = { ...tokenOf(createToken({ kind: "mcp", name: "Reader" }, owner).secret)!, through: "api" as const };
  const make = (project: string, environment: string) => () => createToken({ kind: "ingest", name: "Shop", project, environment }, reader);
  for (const environment of ["PRD", "moon"]) expect(make("default", environment)).toThrow("You cannot give access here.");
  expect(make("nowhere", "moon")).toThrow("This project does not exist.");
});
test.each(["ingest", "api", "mcp", "deploy"] satisfies TokenKind[])("a key made in Settings, to %s", (kind) => {
  const { secret } = createToken({ kind, name: "Shop", environment: "PRD" }, owner);
  expect(masked(secret)).not.toContain(secret);
});
