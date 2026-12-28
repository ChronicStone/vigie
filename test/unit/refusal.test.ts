import { afterEach, expect, spyOn, test } from "bun:test";
import { asking } from "@web/lib/refusal.ts";

const fetched = spyOn(globalThis, "fetch");
afterEach(() => { fetched.mockReset(); });
const answers = (body: unknown, status: number, headers = {}) => fetched.mockResolvedValue(Response.json(body, { status, headers }));

test("what our server refuses before a function runs is said with its status", () => {
  answers({ error: "Sign in first." }, 401);
  expect(asking("/_serverFn/a")).rejects.toThrow("401|Sign in first.");
});

test("JSON of a proxy is never taken for an answer", () => {
  answers({ message: "upstream timed out" }, 504);
  expect(asking("/_serverFn/a")).rejects.toThrow("504|Vigie does not answer");
});

test("what a function refused is left to the library, which knows how to read it", async () => {
  answers({ t: 1 }, 403, { "x-tss-serialized": "true" });
  expect((await asking("/_serverFn/a")).status).toBe(403);
});
