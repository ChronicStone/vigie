import { afterAll, afterEach, expect, jest, setSystemTime, spyOn, test } from "bun:test";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { answering, answeringNode, CALL_LASTS, SIGNATURE } from "../../sdk/app.ts";
import { collect } from "../../server/builder/collect.ts";
import { action as shownAction, field, project } from "../../server/builder/index.ts";
import { text, defineAction, defineEntity } from "../../sdk/index.ts";
import { shared } from "../../sdk/runtime.ts";
import { type CallJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { act } from "../../server/definitions/act.ts";
import { keep } from "../../server/definitions/store.ts";
import { db } from "../../server/state/db.ts";

const pair = () => { const { publicKey, privateKey } = generateKeyPairSync("ed25519"); return { key: `vp_${publicKey.export({ format: "jwk" }).x!}`, secret: privateKey }; };
const ours = pair();
const theirs = pair();

type Order = { id: string; total: number; email: string; secret: string };
const read: string[] = [];
const define = () => {
  defineEntity("order", { of: {} as Order, load: (id) => { read.push(id); return id === "gone" ? null : id === "broken" ? Promise.reject(new Error("no database")) : { id, total: 412.6, email: "ines@example.com", secret: "s" }; } });
  defineAction("send-again", { permission: "tasks:act", input: { order: text() }, handler: async ({ input, actor }) => `${input.order} by ${actor.name}` });
  defineAction("leaks", { permission: "tasks:act", handler: async () => ({ password: "hunter2" }) as never });
  defineAction("slow", { permission: "tasks:act", handler: () => new Promise<string>(() => {}) });
};
/** What these files define, and nothing that another test did. */
const only = (write: () => void) => () => { shared().defined.length = 0; write(); };

const answers = (options: Partial<Parameters<typeof answering>[0]> = {}) => answering({ key: ours.key, environment: "production", definitions: only(define), patience: 50, ...options });
const call = (more: Partial<CallJson> = {}): CallJson => ({ project: "shop", environment: "PRD", at: Date.now(), nonce: crypto.randomUUID(), does: "entities/order/load", input: { id: "o_1" }, fields: ["total"], asker: { id: "u1", name: "Inès", through: "app" }, ...more });
const signed = (body: string, secret: KeyObject = ours.secret) => sign(null, Buffer.from(body), secret).toString("base64url");
const send = (more: Partial<CallJson> = {}, answer = answers()) => { const body = JSON.stringify(call(more)); return answer(body, signed(body)); };

afterEach(() => { setSystemTime(); read.length = 0; });
// The other files read the same definitions.
afterAll(() => void db.query("DELETE FROM definitions").run());

test("it gives the fields that were asked for, and no other", async () => {
  expect(await send()).toEqual({ status: 200, body: { ok: true, value: { total: 412.6 } } });
  expect(await send({ fields: [] })).toEqual({ status: 200, body: { ok: true, value: {} } });
});

test("nothing runs without the signature of this Vigie over this very text", async () => {
  const body = JSON.stringify(call());
  const answer = answers();
  for (const signature of [null, "", "AAAA", signed(body, theirs.secret), signed(body.replace("o_1", "o_2"))]) expect((await answer(body, signature)).status).toBe(401);
  expect((await answer(body.replace("o_1", "o_2"), signed(body))).status).toBe(401);
  expect(read).toEqual([]);
  expect((await answer(body, signed(body))).status).toBe(200);
});

test("without a key the app answers nobody", async () => {
  expect((await send({}, answers({ key: undefined }))).status).toBe(404);
});

test("a key that is none answers nobody, says so, and the app starts", async () => {
  const said = spyOn(console, "error").mockImplementation(() => {});
  expect((await send({}, answers({ key: "vk_an_ingest_key" }))).status).toBe(404);
  expect(said.mock.calls.flat().join()).toContain('starts with "vp_"');
  said.mockRestore();
});

test("a call is good for a minute, and once", async () => {
  const answer = answers();
  const body = JSON.stringify(call());
  const signature = signed(body);
  expect((await answer(body, signature)).status).toBe(200);
  expect((await answer(body, signature)).status).toBe(409);
  const old = JSON.stringify(call({ at: Date.now() - CALL_LASTS - 1 }));
  expect((await answer(old, signed(old))).status).toBe(401);
  const early = JSON.stringify(call({ at: Date.now() + CALL_LASTS + 1000 }));
  expect((await answer(early, signed(early))).status).toBe(401);
  // Its nonce is forgotten only once the call is too old to be good.
  setSystemTime(Date.now() + CALL_LASTS + 1);
  expect((await answer(body, signature)).status).toBe(401);
});

test("a call for staging does nothing in production", async () => {
  expect((await send({ environment: "STG" })).status).toBe(403);
  expect(read).toEqual([]);
});

test("only what is defined can be named", async () => {
  for (const does of ["entities/customer/load", "entities/order/constructor", "constructor", "__proto__", "actions/send-again", ""]) expect((await send({ does })).status).toBe(404);
});

test("a button gives back a sentence, never data", async () => {
  expect((await send({ does: "actions/send-again/run", input: { order: "o_1" } })).body).toEqual({ ok: true, value: "o_1 by Inès" });
  expect((await send({ does: "actions/leaks/run", input: {} })).body).toEqual({ ok: true, value: undefined });
});

test("something slow or broken is said, and never hangs the page", async () => {
  expect(await send({ does: "actions/slow/run", input: {} })).toMatchObject({ status: 500, body: { ok: false, says: "Too slow: It took more than 0.05 s." } });
  expect(await send({ input: { id: "broken" } })).toMatchObject({ status: 500, body: { says: "Error: no database" } });
  expect((await send({ input: { id: "gone" } })).body).toEqual({ ok: true, value: null });
});

test("of many, one that cannot be read does not cost the others, and there is a most", async () => {
  expect((await send({ input: { ids: ["o_1", "broken", "gone", "o_4"] } })).body).toEqual({ ok: true, value: [{ total: 412.6 }, false, null, { total: 412.6 }] });
  await send({ input: { ids: Array.from({ length: 80 }, (_, i) => `n${i}`) } });
  expect(read.filter((id) => id.startsWith("n"))).toHaveLength(50);
});

test("a list gives what was read in time, and says which were not", async () => {
  jest.useFakeTimers();
  try {
    const never = () => void defineEntity("order", { of: {} as Order, load: (id) => (id === "slow" ? new Promise<Order>(() => {}) : { id, total: 1, email: "", secret: "" }) });
    const said = send({ input: { ids: ["o_1", "slow", "o_3"] } }, answers({ definitions: only(never), patience: 10_000 }));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    jest.advanceTimersByTime(3_000);
    expect((await said).body).toEqual({ ok: true, value: [{ total: 1 }, false, { total: 1 }] });
  } finally {
    jest.useRealTimers();
  }
});

test("Node's own request is read whole, and one that is too long is not", async () => {
  const answer = answeringNode({ key: ours.key, environment: "production", definitions: only(define) });
  const request = (body: string, signature: string | undefined, more = {}) => ({ headers: { [SIGNATURE]: signature }, async *[Symbol.asyncIterator]() { for (let i = 0; i < body.length; i += 40) yield Buffer.from(body).subarray(i, i + 40); }, ...more });
  const one = () => { const body = JSON.stringify(call()); return [body, signed(body)] as const; };
  expect((await answer(request(...one()))).status).toBe(200);
  const [parsed, signature] = one();
  expect((await answer(request("", signature, { body: JSON.parse(parsed) }))).status).toBe(200);
  expect((await answer(request("x".repeat(300_000), "AAAA"))).status).toBe(413);
  expect((await answer(request(one()[0], undefined))).status).toBe(401);
});

test("what the adapter does by itself is answered with the same signature, and only when the app allowed it", async () => {
  const heard: unknown[] = [];
  const own = { "outbox/switch": async (input: unknown, asker: unknown) => (heard.push(input, asker), { refused: "no" }) };
  const does = { does: "outbox/switch", input: { key: "crm" } };
  // An app that has no definitions can allow it too.
  expect(await send(does, answering({ key: ours.key, environment: "production", own }))).toEqual({ status: 200, body: { ok: true, value: { refused: "no" } } });
  expect(heard).toEqual([{ key: "crm" }, { id: "u1", name: "Inès", through: "app" }]);
  expect((await send(does)).status).toBe(404);
  expect((await send({ ...does, does: "constructor" }, answers({ own }))).status).toBe(404);
  expect((await send({ ...does, environment: "STG" }, answers({ own }))).status).toBe(403);
  const body = JSON.stringify(call(does));
  expect((await answers({ own })(body, signed(body, theirs.secret))).status).toBe(401);
  expect(heard).toHaveLength(2);
  expect(await send(does, answers({ own: { "outbox/switch": () => new Promise(() => {}) } }))).toMatchObject({ status: 500, body: { says: "Too slow: It took more than 0.05 s." } });
});

test("a text that is too long for the app is refused, and never cut in silence", async () => {
  const { manifest } = collect([project("default", {}), shownAction("note", { needs: "tasks:act", ask: { why: field.text("note.why").title("Why") }, run: async () => "Kept." })]);
  keep(DEFAULT_PROJECT, { manifest, places: {}, by: "Lena", note: "" });
  const press = (why: string) => act(DEFAULT_PROJECT, { id: "note", env: "PRD", input: { why } }, { id: "ada", name: "Ada", through: "app", access: localAccess() });
  await expect(press("a".repeat(2_001))).rejects.toThrow("Why is too long: 2,001 characters, and 2,000 at most.");
  // This one goes on to the app, which has no address here.
  await expect(press("a".repeat(2_000))).rejects.not.toThrow("too long");
});
