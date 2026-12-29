/** Many runs at once, in a browser: picked with the mouse and with the keyboard, read, sent to the app. Needs what places.e2e.ts needs. */
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Page } from "playwright-core";
import { startIdp } from "../support/sign-in.ts";
import { looksOf } from "./looks.ts";
import { complaintsOf, createOwner, ENVIRONMENT, OWNER, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
/** SHOTS=/some/folder keeps a picture of each step. */
const folder = process.env.SHOTS;
const given = { ...process.env };
const asked: { id: string; action: string; reason: string }[] = [];

let vigie: Running;
let dir: string;
let page: Page;
let app: ReturnType<typeof Bun.serve>;
let idp: ReturnType<typeof startIdp>;

/** Its data folder: only until the first account is made does it hold the code. */
const folderOf = () => readdirSync(tmpdir()).filter((name) => name.startsWith("vigie-e2e-")).map((name) => join(tmpdir(), name)).find((one) => existsSync(join(one, "setup-code")) && readFileSync(join(one, "setup-code"), "utf8").trim() === vigie.setupCode)!;

/** An owner who came with a password is never joined to an account of the app on their own say, so the app's token is put where its sign-in leaves it. */
function signInToApp(dir: string, email: string) {
  const accounts = new Database(join(dir, "auth.db"));
  accounts.query(`INSERT INTO "account" (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) SELECT 'app-1', 'ada', 'app', id, 'a-token', 0, 0 FROM "user" WHERE email = ?`).run(email);
  accounts.close();
}

const shot = async (name: string, { height = 900, width = 1440 } = {}) => {
  if (!folder) return;
  await page.setViewportSize({ width, height });
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${folder}/${name}${colorScheme === "light" ? "-light" : ""}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
};

beforeAll(async () => {
  app = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch: async (request) => {
      const [, , , id, , action] = new URL(request.url).pathname.split("/");
      const { reason } = (await request.json()) as { reason: string };
      asked.push({ id: id!, action: action!, reason });
      return asked.length === 2 ? Response.json({ message: "A worker just took it" }, { status: 409 }) : Response.json({ ok: true });
    },
  });
  idp = startIdp({ sub: "ada", email: OWNER.email, name: OWNER.name });
  Object.assign(process.env, { VIGIE_APP_API_URL: `http://127.0.0.1:${app.port}`, VIGIE_APP_NAME: "Comptoir Lune", VIGIE_OIDC_ISSUER: idp.issuer, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "a-secret" });
  vigie = await start({ hours: 6 });
  page = await vigie.open({ colorScheme: "dark" });
  dir = folderOf();
  await createOwner(page, vigie.setupCode);
  signInToApp(dir, OWNER.email);
  await vigie.sql(`INSERT INTO switch_changes (Id, Key, Enabled, Reason, UserId, CreatedAt) VALUES ('1', 'parcelo.read', 0, 'Parcelo is down', 'usr_1', now64() - 5400), ('2', 'parcelo.read', 1, '', 'usr_1', now64() - 600)`);
  await page.evaluate(() => localStorage.setItem("vigie.theme", "system"));
}, 240_000);
afterAll(async () => {
  await vigie?.stop();
  await app?.stop(true);
  idp?.stop();
  for (const name of ["VIGIE_APP_API_URL", "VIGIE_APP_NAME", "VIGIE_OIDC_ISSUER", "VIGIE_OIDC_CLIENT_ID", "VIGIE_OIDC_CLIENT_SECRET"]) if (given[name] === undefined) delete process.env[name]; else process.env[name] = given[name];
});

const open = async (to: string, more: Record<string, string> = {}) => {
  await page.goto(`${to}?${new URLSearchParams({ project: "default", env: ENVIRONMENT, ...more })}`);
  await page.locator("main [role=grid] [role=rowgroup] [role=row]").first().waitFor();
  await page.waitForFunction(() => !document.querySelector("main [aria-busy=true]:not([inert] *)"));
};
const rows = () => page.getByRole("grid", { name: "Runs" }).locator("[role=rowgroup] [role=row]");
const picked = () => page.getByRole("status").filter({ hasText: /^[\d,]+ picked$/ });

test("a check shows on the row under the pointer, shift takes a stretch, and the bar becomes theirs", async () => {
  await open("/jobs/runs", { s: "waiting" });
  const box = (n: number) => rows().nth(n).getByRole("checkbox");
  expect(await box(3).evaluate((one) => getComputedStyle(one).opacity)).toBe("0");
  await rows().nth(3).hover();
  expect(await box(3).evaluate((one) => getComputedStyle(one).opacity)).toBe("1");
  await shot("many-hover");
  await box(1).click();
  await box(4).click({ modifiers: ["Shift"] });
  expect(await picked().innerText()).toBe("4 picked");
  // Nobody opened a run by picking it.
  expect(new URL(page.url()).searchParams.get("at")).toBeNull();
  await shot("many-picked");
  for (const width of [1100, 820]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    expect(Object.values(await looksOf(page)).filter((one) => (Array.isArray(one) ? one.length : one))).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Clear" }).click();
  expect(await picked().count()).toBe(0);
});

test("with the keyboard alone: the row you are on, then a stretch, then none", async () => {
  await page.getByRole("grid", { name: "Runs" }).focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+Space");
  expect(await picked().innerText()).toBe("3 picked");
  await page.keyboard.press("Escape");
  expect(await picked().count()).toBe(0);
});

test("what will happen is said, asked for with a reason, and each answer is counted", async () => {
  await open("/jobs/runs", { s: "waiting" });
  await page.getByRole("grid", { name: "Runs" }).focus();
  await page.getByRole("checkbox", { name: "Pick every row of the page" }).click();
  const n = Number(/^([\d,]+) picked$/.exec(await picked().innerText())![1]!.replaceAll(",", ""));
  await shot("many-all");
  await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  expect(await dialog.innerText()).toMatch(/will be cancelled/);
  await shot("many-dialog");
  await dialog.getByRole("button", { name: /^Cancel \d/ }).click();
  await dialog.getByText("Say why").waitFor();
  expect(asked).toEqual([]);
  await dialog.getByLabel("Why").fill("The carrier is on strike");
  await dialog.getByRole("button", { name: /^Cancel \d/ }).click();
  await dialog.getByText("1 refused").waitFor();
  await page.waitForFunction((of) => document.querySelector("[role=dialog]")?.textContent?.includes(`${of} of ${of}`) ?? false, String(n), { timeout: 20_000 }).catch(() => {});
  await shot("many-done");
  expect(new Set(asked.map(({ action, reason }) => `${action}: ${reason}`))).toEqual(new Set(["cancel: The carrier is on strike"]));
  await dialog.getByRole("button", { name: "Close" }).last().click();
  expect(await picked().count()).toBe(0);
});

test("all that match, though the page shows the first 500, and the app is asked for each once", async () => {
  await vigie.sql(`INSERT INTO spans (Timestamp, ServiceName, Environment, TraceId, SpanId, SpanName, EventsTimestamp, EventsName, EventsAttributes) SELECT now64() - 600 AS at, 'api', '${ENVIRONMENT}', concat('crowd', toString(number)), toString(number), 'record', [at], ['task.recorded'], [map('task.id', concat('crowd-', toString(number)), 'task.kind', 'crowd.send', 'task.key', concat('order:c', toString(number)))] FROM numbers(620)`);
  asked.length = 2;
  await open("/jobs/runs", { s: "waiting", kind: "crowd.send" });
  await page.getByRole("checkbox", { name: "Pick every row of the page" }).click();
  expect(await picked().innerText()).toBe("500 picked");
  await shot("many-more");
  await page.getByRole("button", { name: "All 620 that match" }).click();
  expect(await picked().innerText()).toBe("620 picked");
  await page.getByRole("button", { name: "Run now", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Why").fill("Catch up");
  expect(await dialog.innerText()).toContain("620 runs of crowd.send will run now.");
  await page.keyboard.press("Enter");
  await dialog.getByText("of 620 done").waitFor();
  await page.waitForFunction(() => document.querySelector("[role=dialog] p b")?.textContent === "620", null, { timeout: 40_000 });
  expect(new Set(asked.slice(2).map(({ id }) => id)).size).toBe(620);
  expect(asked).toHaveLength(622);
  await dialog.getByRole("button", { name: "Close" }).last().click();
});

test("nothing to pick on a phone, nor among runs that went well", async () => {
  await open("/jobs/runs", { s: "done" });
  expect(await page.getByRole("checkbox").count()).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/jobs/runs", { s: "waiting" });
  expect(await page.getByRole("checkbox").count()).toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("runs that gave up for one reason: again, or dismissed", async () => {
  // The demo's own failures fall where they fall: some hours have none.
  await vigie.sql(`INSERT INTO logs (Timestamp, ServiceName, Environment, SeverityText, TraceId, LogAttributes) SELECT now64() - 300, 'worker', '${ENVIRONMENT}', 'error', concat('jam', toString(number)), map('action', 'task.attempt', 'outcome', 'failed', 'task.id', concat('jam-', toString(number)), 'task.kind', 'jam.print', 'task.key', concat('order:j', toString(number)), 'task.attempt', '1', 'taskOutcome.type', 'FAIL', 'taskOutcome.code', 'PRINTER_JAMMED', 'error.message', 'The printer is jammed') FROM numbers(12)`);
  await page.goto(`/jobs/runs?${new URLSearchParams({ project: "default", env: ENVIRONMENT, s: "failed", kind: "jam.print" })}`);
  await page.getByRole("button", { name: "Dismiss 12" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("will be dismissed").waitFor();
  expect(await dialog.innerText()).toContain("12 runs of jam.print will be dismissed.");
  await shot("many-gave-up");
  await dialog.getByRole("button", { name: "Close" }).last().click();
});

test("a run of another project, whose environment has the same name, has no button: the application is not its own", async () => {
  const accounts = new Database(join(dir, "auth.db"));
  accounts.exec("INSERT INTO project (id, org_id, slug, name, data_key, retention, agents, created_at) SELECT 'two', org_id, 'two', 'Two', 'two', retention, agents, 0 FROM project WHERE id = 'default'");
  accounts.exec(`INSERT INTO environment (project_id, key, label, protected, position) SELECT 'two', key, label, protected, position FROM environment WHERE project_id = 'default'`);
  accounts.close();
  await vigie.sql(`INSERT INTO spans (Timestamp, Project, ServiceName, Environment, TraceId, SpanId, SpanName, EventsTimestamp, EventsName, EventsAttributes) SELECT now64() - 600 AS at, arrayJoin(['', 'two']), 'api', '${ENVIRONMENT}', 'same', '42', 'record', [at], ['task.recorded'], [map('task.id', '42', 'task.kind', 'same.send', 'task.key', 'order:42')]`);
  for (const [project, buttons] of [["default", 1], ["two", 0]] as const) {
    await open("/jobs/runs", { project, s: "waiting", kind: "same.send" });
    await page.waitForLoadState("networkidle");
    expect([project, await page.getByRole("button", { name: "Run now", exact: true }).count(), await page.getByRole("checkbox").count()]).toEqual([project, buttons, buttons * 2]);
    await page.goto(`/jobs/runs/42?${new URLSearchParams({ project, env: ENVIRONMENT })}`);
    await page.getByText("same.send").first().waitFor();
    await page.waitForLoadState("networkidle");
    expect([project, await page.getByRole("button", { name: "Run now", exact: true }).count()]).toEqual([project, buttons]);
  }
});

test("the page of a schedule says who turned its switch off", async () => {
  await open("/jobs/schedules", { at: "parcelo.tracking.read" });
  const block = page.getByRole("region", { name: "Switch" });
  await block.waitFor();
  expect(await block.innerText()).toMatch(/Turned on[\s\S]*Turned off[\s\S]*Parcelo is down/);
  await shot("schedule-switch");
  expect(complaintsOf(page)).toEqual([]);
});

test("of several issues, one that somebody else merged does not keep the others from what is said of them", async () => {
  const state = new Database(join(dir, "vigie.db"));
  await open("/issues");
  // The names of the groups are rows too.
  const issues = page.locator("main [role=grid] [role=rowgroup] [role=row]").filter({ has: page.getByRole("checkbox") });
  for (const n of [0, 1, 2]) await issues.nth(n).getByRole("checkbox").click();
  expect(await picked().innerText()).toBe("3 picked");
  const fixed = () => state.query<{ n: number }, []>("SELECT count(*) AS n FROM issues WHERE status = 'resolved'").get()!.n;
  const before = fixed();
  // Merged between the press and its answer: the second one, where the first way of doing it stopped.
  let sent: string[] = [];
  await page.route("**/_serverFn/**", (route) => {
    const said = route.request().postData() ?? "";
    if (route.request().method() === "POST" && !sent.length) {
      sent = state.query<{ fp: string }, []>("SELECT fingerprint AS fp FROM issues").all().map(({ fp }) => fp).filter((fp) => said.includes(fp)).toSorted((one, other) => said.indexOf(one) - said.indexOf(other));
      if (sent.length) state.query("DELETE FROM issues WHERE fingerprint = ?").run(sent[1]!);
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Mark as fixed" }).click();
  await page.getByText("2 of 3 done, 1 gone").waitFor();
  await page.unroute("**/_serverFn/**");
  expect(sent).toHaveLength(3);
  expect(fixed()).toBe(before + 2);
  expect(await picked().count()).toBe(0);
  await shot("many-gone");
  state.close();
});

test("the issues that were picked may all leave the list while somebody is asked for", async () => {
  const state = new Database(join(dir, "vigie.db"));
  await open("/issues");
  const issues = page.locator("main [role=grid] [role=rowgroup] [role=row]").filter({ has: page.getByRole("checkbox") });
  for (const n of [0, 1]) await issues.nth(n).getByRole("checkbox").click();
  expect(await picked().innerText()).toBe("2 picked");
  await page.getByRole("button", { name: "Give to" }).click();
  await page.getByRole("dialog").getByText("Give 2 issues to").waitFor();
  // Somebody else fixed every one of them. The list is asked again when the page is looked at.
  state.exec("UPDATE issues SET status = 'resolved'");
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 45_000 });
  expect(await picked().count()).toBe(0);
  await page.getByText("Nothing to triage").waitFor();
  expect(complaintsOf(page)).toEqual([]);
  state.close();
});
