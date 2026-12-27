import { beforeAll, expect, test } from "bun:test";
import { whileAsked } from "../../server/access/asking.ts";
import { QUIET, refused, refusedSince } from "../../server/ingest/refusals.ts";
import { createToken, revokeToken } from "../../server/state/tokens.ts";
import { owner, startAccounts } from "../support/new-server.ts";

beforeAll(() => startAccounts());

test("a key nobody knows is counted, and never shown whole", () => {
  const secret = "vk_somethingFromAnotherServer";
  whileAsked({ id: "1", ip: "203.0.113.20", userAgent: null }, () => { refused(secret, 1000); refused(secret, 2000); });
  const [one] = refusedSince(1000);
  expect(one).toEqual({ key: "vk_some…er", name: null, project: null, why: "unknown", at: null, from: "203.0.113.20", first: 1000, last: 2000, times: 2 });
  expect(JSON.stringify(refusedSince(0))).not.toContain(secret);
});

test("something short is not shown at all, and no key says so", () => {
  refused("password", 5000);
  refused("", 5000);
  expect(refusedSince(5000).map(({ key, why }) => [key, why])).toEqual([["…", "unknown"], ["", "none"]]);
});

test("a key that was revoked has its name and its project", () => {
  const { id, secret } = createToken({ kind: "ingest", name: "shop-api" }, owner);
  revokeToken(id, owner);
  refused(secret, 9000);
  expect(refusedSince(9000)[0]).toMatchObject({ name: "shop-api", project: "default", why: "revoked", at: expect.any(Number) });
});

test("an app that has sent a dead key for long is not the one being connected", () => {
  refused("vk_forgottenInACronOfLastYear", 20_000);
  refused("vk_forgottenInACronOfLastYear", 25_000);
  expect(refusedSince(22_000)).toEqual([]);
  refused("vk_forgottenInACronOfLastYear", 25_000 + QUIET);
  expect(refusedSince(22_000)[0]?.times).toBe(1);
});
