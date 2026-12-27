import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { type Reading, reading } from "../../server/access/reading.ts";
import { asCaller } from "../../server/api/caller.ts";
import { changeGithub, chooseRepository, disconnectGithub, githubHere, githubRepositories } from "../../server/api/github.ts";
import { type Actor, dispatch } from "../../server/api/http.ts";
import { unreadableSecrets } from "../../server/api/kept-secrets.ts";
import { config } from "../../server/config.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { lookAgain, tellGithub } from "../../server/github/watch.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { forgetTokens } from "../../server/lib/github.ts";
import { sourceAround } from "../../server/lib/source.ts";
import { secure } from "../../server/lib/headers.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { type FakePull, startGithub } from "../support/github.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

/** Three services of a shop, released from one repository, told on a GitHub that runs here. */
const CH = process.env.CLICKHOUSE_URL;
const env = config.alertEnvironment;
const github = startGithub();
const real = config.source.api;
const now = Date.now();
const MINUTE = 60_000;
const ada: Actor = { ...owner, id: "ada", through: "app" };
const someone = (id: string, permissions: ProjectPermission[], projects = ["default"]): Actor => ({ id, name: id, through: "app", access: personAccess({ userId: id }, projects.map((project) => ({ project, environments: null, permissions: new Set(permissions) }))) });
const mina = someone("mina", ["telemetry:read"]);
const as = <T>(who: Actor, run: () => T) => asCaller(who, "default", run);
const sha = (letter: string) => letter.repeat(40);
const [PAY0, PAY1, SHELF0, SHELF1, STOCK0, STOCK1, MAIL0, MAIL1] = ["a", "b", "c", "d", "e", "f", "2", "3"].map(sha) as [string, string, string, string, string, string, string, string];

const open = async (path: string, who = ada) => {
  const url = new URL(path, config.publicUrl);
  return secure(await dispatch(new Request(url), url, who));
};
const pull = (number: number, commits: string[], more: Partial<FakePull> = {}): FakePull => ({ number, title: `Change ${number}`, body: null, merged_at: "2026-12-24T10:00:00Z", state: "closed", head: { sha: String(number).padEnd(40, "0") }, commits, ...more });
/** Lines of one route: `n` of them between two moments, counted in minutes before now. */
const runs = (service: string, version: string, from: number, to: number, n: number, { route = "/pay", error = 0, queries = 1, fp = "", ms = 40 } = {}) =>
  exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, ServiceName, ServiceVersion, SeverityText, Body, LogAttributes) SELECT '', '${env}', fromUnixTimestamp64Milli(toInt64(${now - from * MINUTE} + number * ${((from - to) * MINUTE) / n})), concat('${service}${version.slice(0, 1)}${from}-', toString(number)), '${service}', '${version}', 'info', 'request', map('method', 'POST', 'route.pattern', '${route}', 'operation', 'http', 'kind', 'request', 'durationMs', '${ms}', 'db.queries', '${queries}', 'status', if(number < ${error}, '500', '200'), 'outcome', if(number < ${error}, 'failed', 'succeeded'), if(number < ${error}, 'vigie.fingerprint', 'quiet'), '${fp}') FROM numbers(${n})`);
const issue = (fp: string, message: string, entry: string, service: string) =>
  db.query("INSERT INTO issues (fingerprint, project_id, name, message, service, environment, entry, first_seen, last_seen, status, regressed) VALUES (?, 'default', 'Error', ?, ?, ?, ?, ?, ?, 'open', 0)").run(fp, message, service, env, entry, now - 300 * MINUTE, now - 70 * MINUTE);
const checkOf = (number: number) => [...github.checks.values()].filter(({ head_sha }) => head_sha === pull(number, []).head.sha);
const saidOn = (number: number) => [...github.comments.values()].filter((one) => one.pull === number).map(({ body }) => body);
const turn = async () => {
  lookAgain();
  await tellGithub();
};

beforeAll(async () => {
  config.source.api = github.address;
  if (!CH) return;
  await startAccounts();
  await migrate();
  // Payments break with their release. Shelves are five minutes old. Stock is fine, and its bug stops.
  await runs("payments", PAY0, 300, 70, 2300);
  await runs("payments", PAY1, 70, 0.1, 700, { error: 210, queries: 44, fp: "f1" });
  await runs("shelves", SHELF0, 300, 5, 1500, { route: "/shelves" });
  await runs("shelves", SHELF1, 5, 0.1, 40, { route: "/shelves" });
  await runs("stock", STOCK0, 300, 80, 2200, { route: "/stock", error: 220, fp: "f2" });
  await runs("stock", STOCK1, 80, 0.1, 800, { route: "/stock" });
  await runs("mail", MAIL0, 300, 30, 2700, { route: "/letters" });
  await runs("mail", MAIL1, 30, 0.1, 300, { route: "/letters", queries: 61 });
  issue("f1", "Card `declined` is not handled @everyone <img src=x>", "POST /pay", "payments");
  issue("f2", "Stock goes below zero", "POST /stock", "stock");
  issue("f3", "Not this one", "POST /stock", "stock");
  // One repository for three services: what the shelves release brings holds a change to payments too.
  github.history = [PAY0, sha("1"), SHELF0, PAY1, SHELF1, STOCK0, STOCK1, MAIL0, MAIL1];
  github.pulls = [
    pull(214, [sha("1")]), pull(215, [PAY1]), pull(216, [SHELF1]),
    pull(217, [STOCK1], { body: `Fixes ${config.publicUrl}/issues/f2, and is near ${config.publicUrl}/issues/f3` }),
    pull(219, [MAIL1]),
    pull(218, [PAY1], { merged_at: null, state: "open" }),
  ];
}, 60_000);
beforeEach(() => forgetTokens());
afterAll(async () => {
  config.source.api = real;
  void github.stop();
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("GitHub", () => {
  test("says nothing, and calls nobody, before someone connects it", async () => {
    await turn();
    expect(github.calls).toEqual([]);
    expect(as(ada, () => githubHere(ada))).toEqual({ mayChange: true, mayConnect: true, ask: [], app: null, lost: null, connected: null, code: null });
  });

  test("is connected by a person who manages the project: GitHub makes the App and gives its key", async () => {
    expect((await open("/api/github/new?project=default", mina)).status).toBe(403);
    expect((await open("/api/github/new?project=default&organisation=../evil")).headers.get("location")).toContain("/settings/github?problem=");

    const leaving = await open("/api/github/new?project=default&organisation=comptoir-lune");
    const page = await leaving.text();
    // The one page of Vigie that may send a form to another site, and only to GitHub.
    expect(leaving.headers.get("content-security-policy")).toEndWith(`form-action 'self' ${github.address}`);
    expect([...leaving.headers.keys()].filter((name) => name.startsWith("x-vigie"))).toEqual([]);
    expect(page).toContain(`action="${github.address}/organizations/comptoir-lune/settings/apps/new?state=`);
    const asked = JSON.parse(page.match(/name="manifest" value="([^"]+)"/)![1]!.replaceAll("&#34;", '"').replaceAll("&#39;", "'").replaceAll("&#38;", "&")) as Record<string, unknown>;
    expect(asked).toMatchObject({ public: false, default_permissions: { checks: "write", pull_requests: "write", contents: "read" }, redirect_url: `${config.publicUrl}/api/github/created` });
    expect(String(asked.name).length).toBeLessThanOrEqual(34);
    const state = page.match(/state=([\w.%-]+)/)![1]!;

    // Someone else's link, or one that was changed, makes nothing.
    for (const [text, who] of [[state, someone("eve", ["telemetry:read", "project:manage"])], [`${state}x`, ada]] as const) {
      expect((await open(`/api/github/created?code=code-1&state=${text}`, who)).headers.get("location")).toContain("problem=");
    }
    expect(github.calls).toEqual([]);

    const made = await open(`/api/github/created?code=code-1&state=${state}`);
    expect(made.headers.get("location")).toBe(`${github.app.html_url}/installations/new?state=${state}`);
    const stored = db.query<{ key: string }, []>("SELECT key FROM github_app").get()!.key;
    expect(stored).not.toContain("PRIVATE");

    // With one repository there is nothing to choose.
    expect((await open(`/api/github/installed?installation_id=1&state=${state}`)).headers.get("location")).toBe(`${config.publicUrl}/settings/github`);
    expect(as(ada, () => githubHere(ada)).connected).toMatchObject({ repository: "comptoir-lune/shop", private: true, verdict: true, proof: true, block: false, by: "Ada", problem: null, last: null });
    expect(as(mina, () => githubHere(mina))).toMatchObject({ mayChange: false, app: null });
    expect(db.query("SELECT action FROM audit_event WHERE target_type = 'github' ORDER BY id").all()).toEqual([{ action: "Made an App on GitHub" }, { action: "Connected GitHub" }]);
  });

  test("only who manages the project chooses what is said, and where", async () => {
    await expect(as(mina, () => githubRepositories(mina))).rejects.toThrow("You may not do this");
    expect(() => as(mina, () => changeGithub({ block: true }, mina))).toThrow("You may not do this");
    expect(() => as(mina, () => disconnectGithub(mina))).toThrow("You may not do this");
    expect(await as(ada, () => githubRepositories(ada))).toEqual([{ id: 900, name: "comptoir-lune/shop", private: true }]);
    await expect(as(ada, () => chooseRepository({ id: 1 }, ada))).rejects.toThrow("may not open this repository");
  });

  test("the pull requests of a release say what it changed, once its hour is over", async () => {
    // What went out before GitHub was connected is not news.
    await turn();
    expect([checkOf(214), checkOf(215), checkOf(216), checkOf(217)].map(({ length }) => length)).toEqual([0, 1, 1, 0]);
    github.comments.clear();
    db.query("DELETE FROM github_comment").run();
    github.checks.clear();
    db.query("UPDATE github_project SET connected_at = ?").run(now - 100 * MINUTE);
    db.query("DELETE FROM github_release").run();
    db.query("DELETE FROM github_pull").run();
    await turn();
    const [bad] = checkOf(214);
    expect(bad).toMatchObject({ name: "Vigie: payments", status: "completed", conclusion: "neutral", output: { title: "bbbbbbb made 1 thing worse" }, details_url: `${config.publicUrl}/services/releases/${PAY1}` });
    // Two were merged in it, and one of them went out with the shelves too. The open one was not what was released.
    expect(checkOf(215).map(({ name }) => name).toSorted()).toEqual(["Vigie: payments", "Vigie: shelves"]);
    expect(checkOf(218)).toEqual([]);
    expect(saidOn(214)).toHaveLength(1);
    const [text] = saidOn(214);
    expect(text).toStartWith("<!-- vigie -->\n\n**bbbbbbb made 1 thing worse**");
    expect(text).toMatch(/`POST \/pay` fails 3\d% of the time, was 0%/);
    // A message is written as code, so it calls nobody and loads nothing.
    expect(text).toContain(`[\`Card 'declined' is not handled @everyone <img src=x>\`](${config.publicUrl}/issues/f1)`);
    expect(text).toContain("Released with #215.");
    // Five minutes are not enough to compare.
    expect(checkOf(216)).toMatchObject([{ status: "in_progress", output: { title: "ddddddd is out: an hour to compare" } }]);
    expect(saidOn(216)).toEqual([]);
    expect(checkOf(217)).toMatchObject([{ conclusion: "success", output: { title: "fffffff made nothing worse" } }]);
  });

  test("what is worse is said before the hour is over, and looked at until its end", async () => {
    expect(checkOf(219).at(-1)).toMatchObject({ name: "Vigie: mail", status: "completed", conclusion: "neutral" });
    expect(saidOn(219)[0]).toContain("- `POST /letters` asks the database 61 times a call, was 1\n");
    const stateOf = (version: string) => db.query<{ state: string }, [string]>("SELECT state FROM github_release WHERE version = ?").get(version)!.state;
    expect([stateOf(PAY1), stateOf(MAIL1), stateOf(SHELF1)]).toEqual(["done", "waiting", "waiting"]);
  });

  test("an error shows its lines of code from the same repository, with nothing to set up", async () => {
    github.files["apps/pay.ts"] = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
    const stack = "Error: no\n    at pay (/srv/apps/pay.ts:12:3)";
    expect(await as(mina, () => sourceAround(stack, PAY1))).toMatchObject({ path: "apps/pay.ts", line: 12, url: `${github.address}/comptoir-lune/shop/blob/${PAY1}/apps/pay.ts#L12` });
    expect(await sourceAround(stack, STOCK1)).toBeNull();
  });

  test("the code that the settings of the server name belongs to one project, and nobody else reads it", async () => {
    const [stack, inFolder] = ["pay (/srv/apps/pay.ts:12:3)", "info (/srv/packages/adonis/src/logger.ts:3:3)"].map((at) => `Error: no\n    at ${at}`);
    const kept = { ...config.source };
    let asked = 0;
    const other: Reading = { project: { id: "warehouse", dataKey: "warehouse" }, environments: null };
    const said = (who: Actor, project = "default") => asCaller(who, project, () => githubHere(who)).code;
    const lena = someone("lena", ["telemetry:read", "project:manage"], ["warehouse"]);
    // Without a connection of its own, the first project has only what the settings name.
    const { repository_id, ...connected } = db.query<Record<string, string | number>, []>("SELECT * FROM github_project").get()!;
    db.query("DELETE FROM github_project").run();
    try {
      for (const source of [{ repo: "comptoir-lune/shop", token: "github-token" }, { dir: join(import.meta.dir, "../..") }]) {
        const name = source.dir ?? source.repo;
        const at = source.dir ? inFolder : stack;
        // The folder gives its lines. Of the repository it is enough to see that someone asks for them, each time for another commit.
        const reads = async (who: <T>(run: () => T) => T) => {
          github.calls.length = 0;
          const found = await who(() => sourceAround(at, String(asked++).padStart(40, "0")));
          return found !== null || github.calls.some((call) => call.includes("/contents/"));
        };
        const [here, there] = [() => reads((run) => as(mina, run)), () => reads((run) => reading(other, run))];
        Object.assign(config.source, kept, source);
        // One project: it is that one's.
        expect([await here(), await there()]).toEqual([true, false]);
        expect(said(ada)).toEqual({ name, project: "Default", setting: "" });
        // Two, and none is named: nobody's, and Settings says so to who can name one.
        addProject("warehouse");
        expect([await here(), await there()]).toEqual([false, false]);
        expect(said(ada)).toEqual({ name, project: null, setting: "" });
        expect(said(lena, "warehouse")).toBeNull();
        for (const [named, project] of [["warehouse", "warehouse"], ["nowhere", null]] as const) {
          config.source.project = named;
          expect([await here(), await there()]).toEqual([false, project !== null]);
          expect(said(ada)).toEqual({ name, project, setting: named });
          expect(said(lena, "warehouse")).toEqual(project && { name, project, setting: named });
          expect(said(mina)).toBeNull();
        }
        authDb.query("DELETE FROM project WHERE id = 'warehouse'").run();
      }
    } finally {
      authDb.query("DELETE FROM project WHERE id = 'warehouse'").run();
      Object.assign(config.source, kept);
      db.query(`INSERT INTO github_project (repository_id, ${Object.keys(connected).join(", ")}) VALUES (?, ${Object.keys(connected).map(() => "?").join(", ")})`).run(repository_id!, ...Object.values(connected));
    }
  });

  test("a fix is proven in use, and closes the issue the pull request names", async () => {
    const [text] = saidOn(217);
    expect(text).toMatch(/^<!-- vigie -->\n\n\*\*The fix holds:\*\* \[`Stock goes below zero`\]\(.+\/issues\/f2\)\. 0 errors in \d{3} runs since fffffff, \d\d expected at the old rate\.$/);
    const statusOf = (fp: string) => db.query<{ status: string }, [string]>("SELECT status FROM issues WHERE fingerprint = ?").get(fp)!.status;
    expect([statusOf("f1"), statusOf("f2"), statusOf("f3")]).toEqual(["open", "resolved", "open"]);
    expect(db.query("SELECT actor, action, note FROM issue_activity WHERE fingerprint = 'f2'").all()).toEqual([{ actor: "Vigie", action: "Resolved", note: `comptoir-lune/shop#217 says it fixes it, and is out with fffffff.` }]);
    expect(db.query("SELECT actor_name AS who FROM audit_event WHERE action = 'Resolved an issue'").all()).toEqual([{ who: "Vigie" }]);
  });

  test("nothing is said twice, whatever the number of turns", async () => {
    const before = [github.checks.size, github.comments.size];
    github.calls.length = 0;
    await turn();
    await turn();
    expect([github.checks.size, github.comments.size]).toEqual(before as [number, number]);
    expect(github.calls.filter((call) => /^(POST|PATCH) \/repos/.test(call))).toEqual([]);
  });

  test("a bug that comes back changes the comment that said it was fixed", async () => {
    db.query("UPDATE issues SET status = 'open', regressed = 1, regressed_in = '9.1.0' WHERE fingerprint = 'f2'").run();
    await turn();
    expect(saidOn(217)).toEqual([`<!-- vigie -->\n\n**Not fixed yet:** [\`Stock goes below zero\`](${config.publicUrl}/issues/f2). It came back in 9.1.0.`]);
    db.query("UPDATE issues SET status = 'resolved', regressed = 0 WHERE fingerprint = 'f2'").run();
    await turn();
    expect(saidOn(217)[0]).toContain("**The fix holds:**");
  });

  const again = (letter: string) => db.query("DELETE FROM github_release WHERE version = ?").run(sha(letter));
  test("the check fails when the project asks for it", async () => {
    as(ada, () => changeGithub({ block: true }, ada));
    again("b");
    await turn();
    expect(checkOf(214).at(-1)).toMatchObject({ conclusion: "failure" });
    expect(saidOn(214)).toHaveLength(1);
  });

  test("a public repository learns what happened, never what failed or how often", async () => {
    github.repositories[0]!.private = false;
    again("b");
    again("f");
    await turn();
    const said = [...saidOn(214), ...saidOn(217), checkOf(214).at(-1)!.output.summary].join("\n");
    expect(said).toContain("bbbbbbb made 1 thing worse");
    expect(said).toContain("**The fix holds.** [Open the issue in Vigie]");
    expect(said).not.toMatch(/Card|Stock|\/pay|3\d%|runs/);
    expect(as(ada, () => githubHere(ada)).connected!.private).toBe(false);
    github.repositories[0]!.private = true;
  });

  test("a GitHub that is down is asked again, and Settings says so meanwhile", async () => {
    again("b");
    github.down = true;
    await turn();
    expect(as(ada, () => githubHere(ada)).connected!.problem!.says).toBe("GitHub answered 503: Service Unavailable");
    github.down = false;
    const before = github.checks.size;
    await turn();
    expect(github.checks.size).toBe(before + 2);
    expect(as(ada, () => githubHere(ada)).connected).toMatchObject({ problem: null, last: { number: 217, address: `${github.address}/comptoir-lune/shop/pull/217` } });
  });

  test("a closed conversation stops neither the check nor the other pull requests", async () => {
    db.query("DELETE FROM github_pull").run();
    db.query("DELETE FROM github_comment").run();
    github.comments.clear();
    github.locked.add(214);
    again("b");
    await turn();
    expect(checkOf(214).at(-1)).toMatchObject({ status: "completed" });
    expect([saidOn(214).length, saidOn(215).length]).toEqual([0, 1]);
    expect(as(ada, () => githubHere(ada)).connected!.problem!.says).toContain("issue is locked");
  });

  test("a comment that was sent but not written down is found again", async () => {
    db.query("DELETE FROM github_comment WHERE number = 215").run();
    again("b");
    await turn();
    expect(saidOn(215)).toHaveLength(1);
  });

  test("an App that was removed on GitHub says so", async () => {
    forgetTokens();
    github.installed = false;
    again("b");
    await turn();
    expect(as(ada, () => githubHere(ada)).connected!.problem!.says).toContain("may no longer open this repository");
    github.installed = true;
  });

  test("an App whose key cannot be read says so, and another takes its place with what was chosen", async () => {
    db.query("UPDATE github_app SET key = 'AAAA'").run();
    forgetTokens();
    github.calls.length = 0;
    again("b");
    await turn();
    expect(github.calls).toEqual([]);
    expect(as(ada, () => githubHere(ada))).toMatchObject({ lost: { repository: "comptoir-lune/shop" }, app: null, connected: null });
    expect((await unreadableSecrets()).map(({ what }) => what)).toEqual([`GitHub, through ${github.app.name}`]);

    as(ada, () => changeGithub({ proof: false }, ada));
    github.codes.add("code-1");
    const state = (await (await open("/api/github/new?project=default")).text()).match(/state=([\w.%-]+)/)![1]!;
    expect((await open(`/api/github/created?code=code-1&state=${state}`)).headers.get("location")).toStartWith(`${github.app.html_url}/installations/new`);
    // Until the repository is let into this one, nothing is said there.
    expect(as(ada, () => githubHere(ada))).toMatchObject({ lost: null, connected: { problem: { says: expect.stringContaining("may no longer open this repository") } } });
    await open(`/api/github/installed?installation_id=1&state=${state}`);
    expect(as(ada, () => githubHere(ada)).connected).toMatchObject({ repository: "comptoir-lune/shop", problem: null, proof: false, verdict: true });
    as(ada, () => changeGithub({ proof: true }, ada));
    again("b");
    await turn();
    expect(checkOf(214).at(-1)).toMatchObject({ status: "completed" });
    expect(await unreadableSecrets()).toEqual([]);
  });

  test("another project is not connected by it, and each keeps its own", async () => {
    addProject("depot");
    const both = someone("lea", ["telemetry:read", "project:manage"], ["default", "depot"]);
    // Whose code a repository is, only an owner or an admin says: not even which ones there are, taken or not.
    github.repositories.push({ id: 901, full_name: "comptoir-lune/payroll", private: true });
    const leaving = (await open("/api/github/new?project=depot")).headers.get("location")!;
    expect(leaving).toStartWith(`${github.app.html_url}/installations/new`);
    expect((await open("/api/github/new?project=depot", both)).status).toBe(403);
    expect((await open(`/api/github/installed?state=${new URL(leaving).searchParams.get("state")}`, both)).headers.get("location")).toBe(`${config.publicUrl}/settings/github`);
    await expect(asCaller(both, "depot", () => githubRepositories(both))).rejects.toThrow("You may not do this");
    for (const id of [900, 901]) await expect(asCaller(both, "depot", () => chooseRepository({ id }, both))).rejects.toThrow("You may not do this");
    expect(asCaller(both, "depot", () => githubHere(both))).toMatchObject({ connected: null, mayChange: true, mayConnect: false, ask: [] });
    // What is said on the one of theirs is for them to choose.
    expect(as(both, () => changeGithub({ block: false }, both)).connected).toMatchObject({ block: false });
    expect(await asCaller(ada, "depot", () => githubRepositories(ada))).toHaveLength(2);
    github.repositories.pop();
    await asCaller(ada, "depot", () => chooseRepository({ id: 900 }, ada));
    expect(as(ada, () => disconnectGithub(ada))).toEqual({ app: null });
    // Its App stays while the other project uses it, and goes with the last one.
    expect(asCaller(both, "depot", () => githubHere(both)).connected).toMatchObject({ repository: "comptoir-lune/shop" });
    expect(asCaller(both, "depot", () => disconnectGithub(both))).toEqual({ app: github.app.html_url });
    expect(["github_app", "github_project", "github_release", "github_pull", "github_comment", "github_fix"].map((table) => db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n)).toEqual([0, 0, 0, 0, 0, 0]);
    github.calls.length = 0;
    await turn();
    expect(github.calls).toEqual([]);
  });
});
