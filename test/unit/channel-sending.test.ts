import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addChannel } from "../../server/api/settings.ts";
import { type Actor } from "../../server/api/http.ts";
import { changeChannel, channelsPage } from "../../server/api/channels-page.ts";
import { unreadableSecrets } from "../../server/api/kept-secrets.ts";
import { config } from "../../server/config.ts";
import { sendMail } from "../../server/lib/mail.ts";
import { mailbox } from "../support/mailbox.ts";
import { notifyChannels, sendWaiting, unreached, webhookHeaders } from "../../server/sending.ts";
import { db } from "../../server/state/db.ts";
import { upgrade } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const ada: Actor = { ...owner, id: "ada", through: "app" };
const NOTICE = { tone: "firing" as const, title: "Payments fail", summary: "9 in 5 minutes.", fields: [], links: [] };
type Got = { path: string; body: string; headers: Headers };
let got: Got[] = [];
let answer = () => new Response("ok");
const hook = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    got.push({ path: new URL(request.url).pathname, body: await request.text(), headers: request.headers });
    return answer();
  },
});
const add = (name: string) => addChannel({ kind: "webhook", name, target: `http://127.0.0.1:${hook.port}/${name}` }, ada);
const { smtpUrl } = config;

beforeAll(startAccounts);
beforeEach(() => {
  for (const table of ["channels", "outbox", "channel_message"]) db.exec(`DELETE FROM ${table}`);
  got = [];
  answer = () => new Response("ok");
});
afterEach(() => void Object.assign(config, { smtpUrl }));
afterAll(() => hook.stop(true));

test("a message tried again is the same message, still signed with the key shown once", async () => {
  const { secret } = add("pager");
  answer = () => new Response("no", { status: 500 });
  await notifyChannels(NOTICE);
  answer = () => new Response("ok");
  await sendWaiting(Date.now() + 3_600_000);
  await notifyChannels(NOTICE);
  const [first, again, other] = got.map(({ headers }) => headers.get("webhook-id"));
  expect(first).toBeTruthy();
  expect(again).toBe(first!);
  expect(other).not.toBe(first!);
  expect(got[1]!.body).toBe(got[0]!.body);
  const { headers, body } = got[1]!;
  expect(headers.get("webhook-signature")).toBe(webhookHeaders(secret!, body, first!, Number(headers.get("webhook-timestamp")))["webhook-signature"]);
  expect(headers.get("x-vigie-signature-256")).toBe(`sha256=${new Bun.CryptoHasher("sha256", secret!).update(body).digest("hex")}`);
});

test("what a channel took and what waits for it are counted by day", async () => {
  add("pager");
  await notifyChannels(NOTICE);
  answer = () => new Response("no", { status: 500 });
  await notifyChannels(NOTICE);
  await sendWaiting(Date.now() + 3_600_000);
  // It was tried twice, and is one message that was not sent.
  expect(channelsPage().channels).toMatchObject([{ sent: 1, days: [0, 0, 0, 0, 0, 0, 1], refused: { waiting: 1, days: [0, 0, 0, 0, 0, 0, 1] } }]);
});

test("a message goes to the address someone gave, not to where that one points", async () => {
  add("moved");
  answer = () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${hook.port}/elsewhere` } });
  await notifyChannels(NOTICE);
  expect(got.map(({ path }) => path)).toEqual(["/moved"]);
  expect(unreached()).toMatchObject([{ channel: "moved", error: "Answered 307" }]);
});

test("a copy of the database has no address and no key of a channel", async () => {
  const { id, secret } = add("deep-secret-path");
  changeChannel({ id, target: `http://127.0.0.1:${hook.port}/deeper-secret-path` }, ada);
  const row = db.query<{ target: string; secret: string }, [string]>("SELECT target, secret FROM channels WHERE id = ?").get(id)!;
  expect(row.target + row.secret).not.toMatch(/secret-path|127\.0\.0\.1/);
  expect(row.secret).not.toContain(secret!);
  expect(channelsPage().channels).toMatchObject([{ to: `127.0.0.1:${hook.port}` }]);
  await notifyChannels(NOTICE);
  expect(got.map(({ path }) => path)).toEqual(["/deeper-secret-path"]);
});

test("a channel sealed with another secret says so, and is never sent unsigned", async () => {
  const { id } = add("pager");
  db.query("UPDATE channels SET secret = ? WHERE id = ?").run("sealed:AAAA", id);
  await notifyChannels(NOTICE);
  expect(got).toEqual([]);
  expect(unreached()[0]!.error).toContain("Give its address again");
});

test("one secret that cannot be read stops one channel, and giving its address again gives another key", async () => {
  const [lost, fine] = [add("pager"), add("ops")];
  db.query("UPDATE channels SET target = 'sealed:AAAA', secret = 'sealed:AAAA' WHERE id = ?").run(lost.id);
  expect((await unreadableSecrets()).map(({ what }) => what)).toEqual(["The channel pager"]);
  expect(channelsPage().channels).toMatchObject([{ name: "ops", unreadable: false }, { name: "pager", unreadable: true, to: "Unreadable" }]);
  await notifyChannels(NOTICE);
  expect(got.map(({ path }) => path)).toEqual(["/ops"]);

  const target = `http://127.0.0.1:${hook.port}/pager`;
  const { secret } = changeChannel({ id: lost.id, target }, ada);
  expect(secret).toBeTruthy();
  expect(secret).not.toBe(lost.secret);
  expect(channelsPage().channels.map(({ unreadable }) => unreadable)).toEqual([false, false]);
  expect(await unreadableSecrets()).toEqual([]);
  got = [];
  await notifyChannels(NOTICE);
  const { headers, body } = got.find(({ path }) => path === "/pager")!;
  expect(headers.get("webhook-signature")).toBe(webhookHeaders(secret!, body, headers.get("webhook-id")!, Number(headers.get("webhook-timestamp")))["webhook-signature"]);
  // A key that can be read stays the one it was.
  expect(changeChannel({ id: fine.id, target }, ada)).toEqual({ secret: null });
});

test("an upgrade seals the channels that are there, and wipes what they were", () => {
  const path = join(mkdtempSync(join(tmpdir(), "vigie-channels-")), "vigie.db");
  const old = new Database(path);
  const step = VIGIE_MIGRATIONS.findIndex(({ name }) => name === "addresses of channels, sealed");
  upgrade(old, VIGIE_MIGRATIONS.slice(0, step));
  old.query("INSERT INTO channels (id, kind, name, target, secret) VALUES ('c', 'slack', 'Ops', 'https://hooks.slack.example/T0/verysecret', 'signing-key-1')").run();
  upgrade(old, VIGIE_MIGRATIONS);
  old.close();
  for (const file of [path, `${path}-wal`].filter(existsSync)) expect(readFileSync(file, "latin1")).not.toMatch(/verysecret|signing-key-1/);
});

test("a mail server that goes silent is hung up on, so the mail cannot leave later", async () => {
  let closed = 0;
  const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, close: () => void closed++ } });
  Object.assign(config, { smtpUrl: `smtp://127.0.0.1:${silent.port}` });
  const refused = await sendMail({ to: "ops@comptoir-lune.example", subject: "s", text: "t" }, { silence: 200 }).catch((error: Error) => error);
  expect(refused).toBeInstanceOf(Error);
  await Bun.sleep(50);
  expect(closed).toBe(1);
  silent.stop(true);
}, 3_000);

test("a mail tried again is the same mail, so a mailbox shows it once", async () => {
  let says = "451 later\r\n";
  const { mails, server } = mailbox(() => says);
  Object.assign(config, { smtpUrl: `smtp://127.0.0.1:${server.port}` });
  addChannel({ kind: "email", name: "Ops", target: "ops@comptoir-lune.example" }, ada);
  await notifyChannels(NOTICE);
  says = "250 ok\r\n";
  await sendWaiting(Date.now() + 3_600_000);
  const ids = mails.map((mail) => /^Message-ID: (.+)$/im.exec(mail)?.[1]);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toMatch(/^<msg_\d+_\d+@/);
  expect(ids[1]).toBe(ids[0]!);
  expect(unreached()).toEqual([]);
  server.stop(true);
});
