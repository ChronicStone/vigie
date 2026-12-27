import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookiesOf, patiently } from "../support/sign-in.ts";
import { freePort } from "./command.ts";

/** An account that is turned off keeps what it was given, so whoever may not touch it while it is on may not either while it is off. */
const base = `http://127.0.0.1:${freePort()}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-turned-off-"));
let server: Bun.Subprocess<"ignore", "pipe", "inherit">;
beforeAll(async () => {
  const env = { ...process.env, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: new URL(base).port, VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: join(dataDir, "definitions") };
  server = Bun.spawn(["bun", join(import.meta.dir, "../support/accounts-server.ts")], { env, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  await server.stdout.getReader().read();
}, 30_000);
afterAll(async () => {
  server.kill();
  await server.exited;
  rmSync(dataDir, { recursive: true, force: true });
});

const signUp = async (name: string, headers: Record<string, string>) =>
  cookiesOf(await patiently(() => fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify({ name, email: `${name.toLowerCase()}@northwind.example`, password: "a-long-password" }) })));
const ask = async (cookie: string, name: string, data?: unknown) => (await (await fetch(`${base}/ask`, { method: "POST", headers: { cookie }, body: JSON.stringify({ name, data }) })).json()) as { answer?: any; refused?: string };
const EVERYWHERE = { project: null, environments: null };
async function join_(by: string, name: string, role: string) {
  const { answer } = await ask(by, "invitePerson", { email: `${name.toLowerCase()}@northwind.example`, reach: { role, ...EVERYWHERE } });
  return signUp(name, { "x-vigie-invite": new URL(answer.url).searchParams.get("invite")! });
}

let ada = "";
const ids = new Map<string, string>();
const people: Record<string, string> = {};
beforeAll(async () => {
  ada = await signUp("Ada", { "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() });
  await ask(ada, "createRole", { level: "org", name: "Welcomes people", says: "", permissions: ["people:manage"] });
  const { answer } = await ask(ada, "listRoles");
  const welcomes = answer.roles.find(({ name }: { name: string }) => name === "Welcomes people").id;
  for (const [name, role] of [["Olga", "owner"], ["Max", "admin"], ["Pia", "admin"], ["Wim", welcomes], ["Vic", "viewer"]] as const) people[name] = await join_(ada, name, role);
  const page = await ask(ada, "peoplePage");
  for (const person of page.answer.people) ids.set(person.name, person.id);
  for (const name of ["Olga", "Pia", "Vic"]) expect(await ask(ada, "turnOff", { id: ids.get(name), off: true })).toEqual({ answer: { ok: true } });
}, 60_000);

test("an administrator does nothing to an owner who is turned off", async () => {
  const id = ids.get("Olga")!;
  for (const [name, data] of [["resetPassword", id], ["turnOff", { id, off: false }], ["signOutEverywhere", id], ["dropMember", id]] as const) expect([name, await ask(people.Max!, name, data)]).toEqual([name, { refused: expect.stringContaining("Only an owner") }]);
});

test("whoever only manages people makes no password for an administrator who is turned off", async () => {
  expect(await ask(people.Wim!, "resetPassword", ids.get("Pia"))).toEqual({ refused: expect.stringContaining("can do more than you") });
});

test("someone who can do less is let in again as before, and an owner does it to an owner", async () => {
  expect(await ask(people.Max!, "resetPassword", ids.get("Vic"))).toEqual({ answer: { url: expect.any(String) } });
  expect(await ask(people.Max!, "turnOff", { id: ids.get("Vic"), off: false })).toEqual({ answer: { ok: true } });
  expect(await ask(ada, "turnOff", { id: ids.get("Olga"), off: false })).toEqual({ answer: { ok: true } });
});
