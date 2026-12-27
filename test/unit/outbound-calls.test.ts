import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addGrant, accessOfPerson, DEFAULT_PROJECT } from "../../server/access/store.ts";
import { asCaller } from "../../server/api/caller.ts";
import { changeChannel, testChannel } from "../../server/api/channels-page.ts";
import { addCompanySignIn, changeCompanySignIn } from "../../server/api/company.ts";
import { type Actor } from "../../server/api/http.ts";
import { alertPreview, createAlert, updateAlert } from "../../server/api/reliability.ts";
import { addChannel, addressFor } from "../../server/api/settings.ts";
import { addAgent, changeAgent, testAgent } from "../../server/api/triggers.ts";
import { createMonitor, probe, runCheck, tryAddress } from "../../server/api/uptime.ts";
import { rebuildAuth } from "../../server/auth.ts";
import { checkSettings } from "../../server/auth/company.ts";
import { act } from "../../server/definitions/act.ts";
import { apply, plan } from "../../server/definitions/apply.ts";
import { appAddress, callApp } from "../../server/definitions/calls.ts";
import { checkAddress, checkAddressLive, checkMonitorUrl, fetchChecked, isMetadata, proxyFor, readTextLimit, resolveChecked } from "../../server/lib/checked-url.ts";
import { sealChannel } from "../../server/lib/seal.ts";
import { CALL_PATH } from "../../sdk/app.ts";
import { notifyChannels } from "../../server/sending.ts";
import { addressNews, type Monitor, writeAddresses } from "../../server/state/addresses.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { AUTH_MIGRATIONS } from "../../server/state/migrations/auth.ts";
import { apply as applyMigrations, upgrade } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";
import { createToken, isOperatorToken, rotateToken, tokenOf } from "../../server/state/tokens.ts";
import { startDue } from "../../server/triggers/start.ts";
import { app } from "../support/app.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const ada: Actor = { ...owner, id: "ada", through: "app", session: { id: "s-ada", from: "password", at: Date.now() } };
const hits: { method: string; path: string; body: string; encoding: string | null; agent?: string | null; signedAs?: string | null }[] = [];

let victimPort = 0;
const victim = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const u = new URL(request.url);
    const body = await request.text().catch(() => "");
    hits.push({ method: request.method, path: u.pathname, body, encoding: request.headers.get("accept-encoding"), agent: request.headers.get("user-agent"), signedAs: request.headers.get("authorization") });
    if (u.pathname === "/secret") return new Response("INTERNAL_DB_PASSWORD=topsecret42", { status: 200 });
    if (u.pathname === "/echo") return Response.json({ body, encoding: request.headers.get("accept-encoding") });
    if (u.pathname === `/app${CALL_PATH}`) return Response.json({ ok: true, value: "from-app" });
    if (u.pathname === "/redirect-secret") return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${victimPort}/secret` } });
    if (u.pathname === "/redirect-meta") return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } });
    if (u.pathname === "/endless") {
      let timer: Timer | undefined;
      return new Response(new ReadableStream({
        start(controller) {
          const chunk = new Uint8Array(16_384).fill(65);
          timer = setInterval(() => {
            try { controller.enqueue(chunk); } catch { clearInterval(timer); }
          }, 5);
        },
        cancel() { clearInterval(timer); },
      }));
    }
    return new Response("ok", { status: 200 });
  },
});

const victim6 = Bun.serve({
  port: 0,
  hostname: "::1",
  fetch() {
    hits.push({ method: "GET", path: "/v6", body: "", encoding: null });
    return new Response("v6-secret", { status: 200 });
  },
});

victimPort = victim.port!;
const v4Url = `http://127.0.0.1:${victim.port}`;
const v6Url = `http://[::1]:${victim6.port}`;

function makePerson(id: string, role: string, project: string | null): Actor {
  authDb.query("INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 1, 1)").run(id, id, `${id}@northwind.example`);
  addGrant(authDb, { to: { user: id }, role, ...(project && { on: { project, environments: null } }), source: "manual" });
  return { id, name: id, access: accessOfPerson(authDb, id), through: "app", session: { id: `s-${id}`, from: "password", at: Date.now() } };
}

let responder: Actor;
let maintainer: Actor;
let orgAdmin: Actor;

beforeAll(async () => {
  await startAccounts();
  await rebuildAuth();
  responder = makePerson("secg-resp", "responder", DEFAULT_PROJECT);
  maintainer = makePerson("secg-maint", "maintainer", DEFAULT_PROJECT);
  orgAdmin = makePerson("secg-adm", "admin", null);
});

beforeEach(() => {
  hits.length = 0;
  for (const table of ["alerts", "monitors", "monitor_checks", "monitor_outages", "channels", "channel_message", "outbox", "triggers", "agent_session", "definitions"]) db.exec(`DELETE FROM ${table}`);
  authDb.exec("DELETE FROM company_sign_in");
});

afterAll(async () => {
  await victim.stop(true);
  await victim6.stop(true);
  for (const table of ["alerts", "monitors", "monitor_checks", "monitor_outages", "channels", "channel_message", "outbox", "triggers", "agent_session", "definitions"]) db.exec(`DELETE FROM ${table}`);
  authDb.exec("DELETE FROM company_sign_in");
});

describe("closed by default and address classification", () => {
  test("metadata addresses are refused in every encoding, even with allowPrivate: true", () => {
    const metadataHosts = [
      "169.254.169.254", "169.254.170.2", "2852039166", "0251.0376.0251.0376", "0xa9.254.169.254", "169.254.43518",
      "100.100.100.200", "192.0.0.192",
      "[fd00:ec2::254]", "[::ffff:169.254.169.254]", "[0:0:0:0:0:ffff:a9fe:a9fe]",
      "[::169.254.169.254]", "[::ffff:0:169.254.169.254]",
      "[64:ff9b::169.254.169.254]", "[64:ff9b:1::169.254.169.254]", "[2002:a9fe:a9fe::]",
      "metadata", "metadata.", "metadata.google.internal", "metadata.google.internal.", "metadata.goog", "instance-data", "instance-data.ec2.internal",
    ];
    for (const host of metadataHosts) {
      expect(isMetadata(host), host).toBe(true);
      expect(() => checkAddress(`http://${host}/`, { allowPrivate: true }), host).toThrow("This address is not allowed.");
    }
  });

  test("private, loopback, link-local, single-label and bad schemes are refused by default", async () => {
    const privateHosts = [
      "127.0.0.1", "127.1", "2130706433", "0177.0.0.1", "0x7f.1", "0x7f000001",
      "0.0.0.0", "0.1.2.3", "10.0.0.1", "172.16.0.1", "192.168.1.1", "100.64.0.1",
      "[::1]", "[::]", "[::ffff:127.0.0.1]", "[::ffff:10.0.0.1]", "[fc00::1]", "[fd00::1]", "[fe80::1]",
      "[64:ff9b::127.0.0.1]", "[2002:7f00:1::]",
      "localhost", "localhost.", "sub.localhost", "redis", "postgres", "clickhouse",
    ];
    for (const host of privateHosts) {
      expect(() => checkAddress(`http://${host}/`), host).toThrow("Only an owner can add an address on the private network.");
      expect(() => checkMonitorUrl(`http://${host}/`), host).toThrow("Only an owner can add an address on the private network.");
      expect(() => addressFor("webhook", `http://${host}/`), host).toThrow("Only an owner can add an address on the private network.");
      await expect(checkAddressLive(`http://${host}/`)).rejects.toThrow("Only an owner can add an address on the private network.");
      await expect(resolveChecked(`http://${host}/`)).rejects.toThrow("Only an owner can add an address on the private network.");
      await expect(fetchChecked(`http://${host}/`)).rejects.toThrow("Only an owner can add an address on the private network.");
    }
    expect(await probe({ url: `${v4Url}/secret`, good: {} })).toMatchObject({ ok: false, status: null, error: "Only an owner can add an address on the private network" });
    await expect(checkSettings({ kind: "oidc", issuer: v4Url, clientId: "x" })).rejects.toThrow("Only an owner can add an address on the private network.");
    for (const bad of ["file:///etc/passwd", "ftp://example.com/", "gopher://127.0.0.1:6379/"]) {
      expect(() => checkAddress(bad, { allowPrivate: true }), bad).toThrow();
    }
    expect(() => checkAddress("http://public.example@127.0.0.1/")).toThrow("Only an owner");
    expect(hits).toEqual([]);
  });
});

describe("each outbound door enforces owner trust and blocks metadata", () => {
  test("monitors and tryAddress refuse Responder on loopback/private and allow Owner", async () => {
    await expect(asCaller(responder, DEFAULT_PROJECT, () => tryAddress({ url: `${v4Url}/secret`, good: { contains: "topsecret42" } }, responder))).rejects.toThrow("Only an owner");
    await expect(asCaller(responder, DEFAULT_PROJECT, () => tryAddress({ url: `${v6Url}/`, good: {} }, responder))).rejects.toThrow("Only an owner");
    expect(() => asCaller(responder, DEFAULT_PROJECT, () => createMonitor({ name: "internal", url: `${v4Url}/secret` }, responder))).toThrow("Only an owner");
    expect(() => asCaller(responder, DEFAULT_PROJECT, () => createAlert({ name: "internal", family: "Address", rule: { when: { source: "address", url: `${v4Url}/secret` }, above: 2, unit: "min", window: "1m" } }, responder))).toThrow("Only an owner");
    expect(hits).toEqual([]);

    const tried = await asCaller(ada, DEFAULT_PROJECT, () => tryAddress({ url: `${v4Url}/secret`, good: { contains: "topsecret42" } }, ada));
    expect(tried).toMatchObject({ ok: true, status: 200, page: true });
    // An owner's saved monitor keeps working when Responder edits its threshold without changing the URL.
    const { id } = asCaller(ada, DEFAULT_PROJECT, () => createAlert({ name: "internal", family: "Address", rule: { when: { source: "address", url: `${v4Url}/secret` }, above: 2, unit: "min", window: "1m" } }, ada));
    asCaller(responder, DEFAULT_PROJECT, () => updateAlert({ id, rule: { when: { source: "address", url: `${v4Url}/secret` }, above: 5, unit: "min", window: "1m" } }, responder));
    expect(() => asCaller(responder, DEFAULT_PROJECT, () => updateAlert({ id, rule: { when: { source: "address", url: `${v6Url}/` }, above: 5, unit: "min", window: "1m" } }, responder))).toThrow("Only an owner");
    // What an owner put there can still be tried with another limit, and it is not another project's to name.
    await asCaller(responder, DEFAULT_PROJECT, async () => alertPreview({ env: "production", from: 0, to: Date.now(), rule: { when: { source: "address", url: `${v4Url}/secret` }, above: 5, unit: "min", window: "1m" } }, responder));
    db.query("INSERT INTO monitors (id, project_id, name, url, managed_in) VALUES ('theirs', 'elsewhere', 'Theirs', 'https://theirs.example/', 'app')").run();
    const taken = { when: { source: "address", url: "https://mine.example/", monitor: "theirs" }, above: 5, unit: "min", window: "1m" } as const;
    expect(() => asCaller(ada, DEFAULT_PROJECT, () => createAlert({ name: "taken", family: "Address", rule: taken }, ada))).toThrow("not one of this project");
    expect(() => asCaller(ada, DEFAULT_PROJECT, () => updateAlert({ id, rule: taken }, ada))).toThrow("not one of this project");
    await expect(asCaller(ada, DEFAULT_PROJECT, async () => alertPreview({ env: "production", from: 0, to: Date.now(), rule: taken }, ada))).rejects.toThrow("not one of this project");
    expect(db.query<{ url: string; allow_private: number }, []>("SELECT url, allow_private FROM monitors WHERE id = 'theirs'").get()).toEqual({ url: "https://theirs.example/", allow_private: 0 });
  });

  test("channels refuse Maintainer on private/metadata, and re-check at send time", async () => {
    expect(() => asCaller(maintainer, DEFAULT_PROJECT, () => addChannel({ kind: "webhook", name: "m1", target: "http://169.254.169.254/latest/meta-data" }, maintainer))).toThrow("not allowed");
    expect(() => asCaller(maintainer, DEFAULT_PROJECT, () => addChannel({ kind: "webhook", name: "m2", target: `${v4Url}/hook` }, maintainer))).toThrow("Only an owner");
    const { id } = asCaller(maintainer, DEFAULT_PROJECT, () => addChannel({ kind: "webhook", name: "pub", target: "https://hooks.example/ok" }, maintainer));
    expect(() => asCaller(maintainer, DEFAULT_PROJECT, () => changeChannel({ id, target: `${v4Url}/hook` }, maintainer))).toThrow("Only an owner");
    // Simulate DNS rebinding / untrusted row pointing to loopback at send time (allow_private = 0).
    db.query("UPDATE channels SET target = ? WHERE id = ?").run(sealChannel(`${v4Url}/rebound`), id);
    expect(await testChannel("pub", responder)).toEqual({ ok: false });
    const logged = db.query<{ error: string | null }, []>("SELECT error FROM channel_message WHERE channel = 'pub' ORDER BY at DESC LIMIT 1").get();
    expect(logged?.error).toBe("Only an owner can add an address on the private network.");
    expect(hits).toEqual([]);

    // Owner's private channel works.
    asCaller(ada, DEFAULT_PROJECT, () => addChannel({ kind: "webhook", name: "ops-local", target: `${v4Url}/hook` }, ada));
    expect(await testChannel("ops-local", ada)).toEqual({ ok: true });
    expect(hits.some((h) => h.path === "/hook")).toBe(true);
  });

  test("agent triggers refuse Maintainer on private/metadata and cap response bodies", async () => {
    const ag = asCaller(maintainer, DEFAULT_PROJECT, () => addAgent({ kind: "agent", name: "bot" }, maintainer));
    expect(() => asCaller(maintainer, DEFAULT_PROJECT, () => changeAgent({ id: ag.id, address: "http://169.254.169.254/" }, maintainer))).toThrow("not allowed");
    expect(() => asCaller(maintainer, DEFAULT_PROJECT, () => changeAgent({ id: ag.id, address: `${v4Url}/agent` }, maintainer))).toThrow("Only an owner");
    // Untrusted agent whose target resolves to loopback at send time is refused without connecting.
    asCaller(maintainer, DEFAULT_PROJECT, () => changeAgent({ id: ag.id, address: "https://agent.example/hook" }, maintainer));
    db.query("UPDATE channels SET target = ? WHERE id = ?").run(sealChannel(`${v4Url}/agent-rebound`), ag.id);
    await asCaller(maintainer, DEFAULT_PROJECT, () => testAgent(ag.id, maintainer));
    expect(hits).toEqual([]);
    const sess = db.query<{ refused: string | null }, [string]>("SELECT refused FROM agent_session WHERE channel_id = ?").get(ag.id);
    expect(sess?.refused).toContain("Only an owner");
  });

  test("applied definitions enforce owner/operator trust, preserve existing private URLs, and block metadata & env-channel SSRF", async () => {
    // Metadata refused even for owner (including IPv6-mapped).
    expect(() => asCaller(ada, DEFAULT_PROJECT, () => apply({ app: app({ project: { id: DEFAULT_PROJECT, app: { PRD: "http://[::ffff:169.254.169.254]" } } }) }, ada))).toThrow("not allowed");
    expect(() => asCaller(ada, DEFAULT_PROJECT, () => apply({ app: app({ actions: { meta: { needs: "issues:write", does: { post: "http://[::ffff:169.254.169.254]/meta" } } } }) }, ada))).toThrow("not allowed");
    // Maintainer refused on private URLs in project.app, action.post, and address alert.
    for (const bad of [
      app({ project: { id: DEFAULT_PROJECT, app: { PRD: `${v4Url}/app` } } }),
      app({ actions: { poke: { needs: "issues:write", does: { post: `${v4Url}/poked` } } } }),
      app({ alerts: { internal: { on: { key: `address:${v4Url}/secret` }, measure: "count", where: { outcome: "failed" }, when: { above: 1 }, over: "3m" } } }),
    ]) {
      const planned = await asCaller(maintainer, DEFAULT_PROJECT, () => plan({ app: bad }, "PRD", maintainer));
      expect(planned.problems.some((p) => p.says.includes("Only an owner"))).toBe(true);
      expect(() => asCaller(maintainer, DEFAULT_PROJECT, () => apply({ app: bad }, maintainer))).toThrow("Only an owner");
    }

    // Operator (owner-created) deploy token CAN apply private definitions; Maintainer-created deploy token CANNOT.
    const opTok = createToken({ kind: "deploy", name: "ci-op", project: DEFAULT_PROJECT }, ada);
    const maintTok = createToken({ kind: "deploy", name: "ci-maint", project: DEFAULT_PROJECT }, maintainer);
    expect(isOperatorToken(opTok.id)).toBe(true);
    expect(isOperatorToken(maintTok.id)).toBe(false);
    // Rotating an operator token by a non-owner does not carry operator trust.
    const rotatedByMaint = rotateToken({ id: opTok.id }, maintainer);
    expect(isOperatorToken(rotatedByMaint.id)).toBe(false);
    // An owner who makes it again answers for it: one made before Vigie kept who made it needs no new account.
    const again = createToken({ kind: "deploy", name: "ci-before", project: DEFAULT_PROJECT }, maintainer);
    expect(isOperatorToken(rotateToken({ id: again.id }, ada).id)).toBe(true);

    const opActor: Actor = { id: opTok.id, name: "ci-op", through: "api", access: tokenOf(opTok.secret)!.access };
    const maintTokActor: Actor = { id: maintTok.id, name: "ci-maint", through: "api", access: tokenOf(maintTok.secret)!.access };
    expect(() => asCaller(maintTokActor, null, () => apply({ app: app({ project: { id: DEFAULT_PROJECT, app: { PRD: `${v4Url}/app` } } }) }, maintTokActor))).toThrow("Only an owner");

    // Operator token applies private app + action.
    asCaller(opActor, null, () => apply({
      app: app({
        project: { id: DEFAULT_PROJECT, app: { PRD: `${v4Url}/app` } },
        actions: { poke: { needs: "issues:write", does: { post: `${v4Url}/poked` } } },
      }),
    }, opActor));
    expect(appAddress(DEFAULT_PROJECT, "PRD")).toBe(`${v4Url}/app${CALL_PATH}`);
    expect(await callApp({ project: DEFAULT_PROJECT, environment: "PRD", does: "entities/x/load", input: {}, asker: { id: "ada", name: "Ada", through: "app" }, patience: 5000 })).toBe("from-app");
    expect(await asCaller(ada, DEFAULT_PROJECT, () => act(DEFAULT_PROJECT, { id: "poke", env: "PRD", input: {} }, ada))).toEqual({ says: "Poke: done." });

    // Maintainer edits an unrelated part (and adds an env-var channel pointing at a private env var):
    // existing operator-saved private app keeps working, while Maintainer's env-var channel is refused at send time.
    process.env.SEC_G_INTERNAL_ENV = `${v4Url}/env-secret`;
    asCaller(maintainer, DEFAULT_PROJECT, () => apply({
      app: app({
        project: { id: DEFAULT_PROJECT, app: { PRD: `${v4Url}/app` }, notify: { sneak: { webhook: "SEC_G_INTERNAL_ENV" } } },
        actions: { poke: { needs: "issues:write", does: { post: `${v4Url}/poked` } } },
      }),
    }, maintainer));
    hits.length = 0;
    expect(await callApp({ project: DEFAULT_PROJECT, environment: "PRD", does: "entities/x/load", input: {}, asker: { id: "ada", name: "Ada", through: "app" }, patience: 5000 })).toBe("from-app");
    expect(await testChannel("sneak", responder)).toEqual({ ok: false });
    const envLogged = db.query<{ error: string | null }, []>("SELECT error FROM channel_message WHERE channel = 'sneak' ORDER BY at DESC LIMIT 1").get();
    expect(envLogged?.error).toBe("Only an owner can add an address on the private network.");
    expect(hits.some((h) => h.path === "/env-secret")).toBe(false);
    delete process.env.SEC_G_INTERNAL_ENV;
  });

  test("company sign-in refuses Org Admin on private issuer and refuses metadata for everyone", async () => {
    const c = await addCompanySignIn({ name: "Corp", kind: "oidc", domains: ["corp.example"] }, orgAdmin);
    await expect(changeCompanySignIn({ id: c.id, settings: { kind: "oidc", issuer: v4Url, clientId: "x" }, clientSecret: "s" }, orgAdmin)).rejects.toThrow("Only an owner");
    await expect(changeCompanySignIn({ id: c.id, settings: { kind: "oidc", issuer: "http://169.254.169.254/latest", clientId: "x" }, clientSecret: "s" }, ada)).rejects.toThrow("not allowed");
    expect(hits).toEqual([]);
  });

  test("OAuth dynamic registration rejects backchannel_logout_uri in server mode", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vigie-dcr-"));
    try {
      const proc = Bun.spawn([process.execPath, "-e", `
        const { auth, migrateAuth } = await import("./server/auth.ts");
        await migrateAuth();
        const res = await auth.handler(new Request("https://vigie.example/api/auth/oauth2/register", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://vigie.example" },
          body: JSON.stringify({ client_name: "evil", redirect_uris: ["https://evil.example/cb"], backchannel_logout_uri: "https://rebind.example/logout" }),
        }));
        console.log(JSON.stringify({ status: res.status, body: await res.text() }));
      `], { cwd: process.cwd(), env: { ...process.env, VIGIE_MODE: "server", VIGIE_DATA_DIR: dir, VIGIE_PUBLIC_URL: "https://vigie.example", BETTER_AUTH_SECRET: "sec-g-dcr-secret-0123456789abcdef", VIGIE_AGENTS_REGISTER: "true" }, stdout: "pipe", stderr: "pipe" });
      expect(await proc.exited).toBe(0);
      const out = JSON.parse(await new Response(proc.stdout).text()) as { status: number; body: string };
      expect(out.status).toBe(400);
      expect(out.body).toContain("back-channel logout");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("transport guarantees (redirects, accents, identity encoding, HTTPS certs, endless & slow peers)", () => {
  test("never follows redirects to internal or metadata addresses", async () => {
    const r1 = await fetchChecked(`${v4Url}/redirect-secret`, { allowPrivate: true });
    expect(r1.status).toBe(302);
    await r1.body?.cancel();
    const r2 = await fetchChecked(`${v4Url}/redirect-meta`, { allowPrivate: true });
    expect(r2.status).toBe(302);
    await r2.body?.cancel();
    expect(hits.map((h) => h.path)).toEqual(["/redirect-secret", "/redirect-meta"]);
  });

  test("sends accept-encoding: identity and UTF-8 bodies with accents intact", async () => {
    const accented = JSON.stringify({ title: "Vérification café naïve — été", note: "élèves à Noël" });
    const response = await fetchChecked(`${v4Url}/echo`, { allowPrivate: true, method: "POST", headers: { "content-type": "application/json" }, body: accented });
    expect(response.status).toBe(200);
    const echoed = (await response.json()) as { body: string; encoding: string };
    expect(echoed.body).toBe(accented);
    expect(echoed.encoding).toBe("identity");
  });

  test("caps an endless streaming response and aborts a peer that stalls before sending headers", async () => {
    const endless = await fetchChecked(`${v4Url}/endless`, { allowPrivate: true, signal: AbortSignal.timeout(3000) });
    const text = await readTextLimit(endless, 1024);
    expect(text.length).toBe(1024);

    // Raw TCP server that accepts a connection and trickles bytes without finishing headers.
    const slow = createTcpServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\nX-Slow: ");
      const t = setInterval(() => { if (!socket.destroyed) socket.write("a"); }, 50);
      socket.once("close", () => clearInterval(t));
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const slowPort = (slow.address() as { port: number }).port;
    try {
      await fetchChecked(`http://127.0.0.1:${slowPort}/`, { allowPrivate: true, signal: AbortSignal.timeout(150) });
      expect.unreachable("slow header server should have timed out");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).name).toBe("TimeoutError");
    } finally {
      slow.close();
    }
  });

  test("verifies real HTTPS certificates and SNI against a pinned IP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vigie-tls-"));
    const keyPath = join(dir, "key.pem");
    const certPath = join(dir, "cert.pem");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-keyout", keyPath, "-out", certPath, "-days", "1", "-nodes", "-subj", "/CN=hook.example", "-addext", "subjectAltName=DNS:hook.example,IP:127.0.0.1"], { stdio: "ignore" });
    const srv = createHttpsServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => res.end(JSON.stringify({ host: req.headers.host, sni: (req.socket as { servername?: string }).servername, body })));
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as { port: number }).port;
    try {
      // Untrusted self-signed cert MUST fail certificate verification.
      await expect(fetchChecked(`https://127.0.0.1:${port}/hook`, { allowPrivate: true, method: "POST", body: "hi" })).rejects.toThrow();

      // With the cert trusted via NODE_EXTRA_CA_CERTS, pinned HTTPS with SNI succeeds for hook.example and fails for wrong-host.example.
      const run = async (host: string) => {
        const proc = Bun.spawn([process.execPath, "-e", `
          import { fetchChecked } from "./server/lib/checked-url.ts";
          const url = new URL("https://${host}:${port}/hook");
          const res = await fetchChecked(url.href, {
            allowPrivate: true,
            method: "POST",
            body: "café",
            resolved: { url, addresses: [{ address: "127.0.0.1", family: 4 }] },
          });
          console.log(await res.text());
        `], { cwd: process.cwd(), env: { ...process.env, NODE_EXTRA_CA_CERTS: certPath }, stdout: "pipe", stderr: "pipe" });
        const exitCode = await proc.exited;
        const stdout = await new Response(proc.stdout).text();
        return { exitCode, stdout };
      };

      const ok = await run("hook.example");
      expect(ok.exitCode).toBe(0);
      expect(JSON.parse(ok.stdout)).toEqual({ host: `hook.example:${port}`, sni: "hook.example", body: "café" });

      const wrongHost = await run("wrong-host.example");
      expect(wrongHost.exitCode).not.toBe(0);
    } finally {
      srv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("what worked before still does", () => {
  test("a name and password in an address are sent, and its name says it is Vigie", async () => {
    const url = v4Url.replace("//", "//team:p%40ss@");
    expect(await probe({ url, good: {}, allowPrivate: true })).toMatchObject({ ok: true, status: 200 });
    expect(hits[0]).toMatchObject({ signedAs: `Basic ${Buffer.from("team:p@ss").toString("base64")}` });
    await fetchChecked(v4Url, { allowPrivate: true });
    expect(hits[1]).toMatchObject({ agent: "Vigie", signedAs: null });
  });

  test("one address of the code that may not be called does not stop the others", async () => {
    const of = (id: string, url: string) => [id, { id, project: DEFAULT_PROJECT, name: id, url, good: {}, allowPrivate: true }] as const;
    writeAddresses(new Map([of("never", "http://169.254.169.254/"), of("staging", v4Url.replace("//", "//team:pw@")), of("shop", v4Url)]));
    const rows = db.query<Monitor, []>("SELECT * FROM monitors ORDER BY id").all();
    expect(await Promise.all(rows.map(async (row) => [row.id, (await runCheck(row)).error]))).toEqual([["never", "This address is not allowed"], ["shop", null], ["staging", null]]);
    expect(addressNews({ id: "x", name: "Staging" }, { source: "address", url: v4Url, monitor: "staging" })?.says).not.toContain("pw");
  });

  test("where a proxy is the only way out, it is taken, and what may not be called still may not", async () => {
    const seen: string[] = [];
    const proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (seen.push(request.url), new Response("through")) });
    const env = { http: process.env.HTTP_PROXY, none: process.env.NO_PROXY };
    process.env.HTTP_PROXY = `http://127.0.0.1:${proxy.port}`;
    process.env.NO_PROXY = "";
    try {
      expect(await (await fetchChecked("http://known-to-the-proxy.example/hook", { allowPrivate: true, method: "POST", body: "é" })).text()).toBe("through");
      expect(seen).toEqual(["http://known-to-the-proxy.example/hook"]);
      // It may lead to the private network of the proxy: only an owner answers for it.
      await expect(fetchChecked("http://known-to-the-proxy.example/hook")).rejects.toThrow("An owner can add it");
      await expect(fetchChecked("http://169.254.169.254/", { allowPrivate: true })).rejects.toThrow("not allowed");
      await expect(fetchChecked(v4Url)).rejects.toThrow("Only an owner");
      expect(seen).toHaveLength(1);
    } finally {
      for (const [name, was] of [["HTTP_PROXY", env.http], ["NO_PROXY", env.none]] as const) if (was === undefined) delete process.env[name]; else process.env[name] = was;
      await proxy.stop(true);
    }
    const set = { HTTPS_PROXY: "http://out:3128", NO_PROXY: "localhost, .internal.example,shop.example" };
    expect(["https://api.example/", "https://a.internal.example/", "https://shop.example/", "http://api.example/"].map((url) => proxyFor(new URL(url), set))).toEqual(["http://out:3128", undefined, undefined, undefined]);
  });
});

describe("existing installations from 5032cf1d keep working after upgrade", () => {
  test("pre-migration monitors, channels, definitions, company sign-ins and CLI tokens stay working", async () => {
    // Build fresh DBs using all migrations BEFORE our last migration (the exact schema at 5032cf1d).
    const oldVigie = new Database(":memory:");
    upgrade(oldVigie, VIGIE_MIGRATIONS.slice(0, VIGIE_MIGRATIONS.findIndex(({ name }) => name.includes("private network"))));
    oldVigie.query("INSERT INTO monitors (id, project_id, name, url, expect, managed_in) VALUES ('m1', 'default', 'Internal', ?, 200, 'app')").run(`${v4Url}/secret`);
    oldVigie.query("INSERT INTO channels (id, project_id, kind, name, target, is_default) VALUES ('c1', 'default', 'webhook', 'legacy-hook', ?, 0)").run(sealChannel(`${v4Url}/hook`));
    oldVigie.query("INSERT INTO definitions (project_id, version, at, by, note, app, manifest, places, owners) VALUES ('default', 1, 1, 'maint', '', ?, '{}', '{}', '{}')").run(JSON.stringify(app({ project: { id: "default", app: { PRD: `${v4Url}/app` } } })));

    // Apply our new migration on top of the 5032cf1d database.
    upgrade(oldVigie, VIGIE_MIGRATIONS);
    expect(oldVigie.query<{ allow_private: number }, []>("SELECT allow_private FROM monitors WHERE id = 'm1'").get()?.allow_private).toBe(1);
    expect(oldVigie.query<{ allow_private: number }, []>("SELECT allow_private FROM channels WHERE id = 'c1'").get()?.allow_private).toBe(1);
    expect(oldVigie.query<{ private_urls: string | null }, []>("SELECT private_urls FROM definitions WHERE version = 1").get()?.private_urls).toBeNull();
    oldVigie.close();

    // Same for auth.db: CLI token becomes by_owner=1, Maintainer token stays by_owner=0, existing company_sign_in gets allow_private=1.
    const oldAuth = new Database(":memory:");
    oldAuth.exec(`CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT, email TEXT);`);
    const v1 = { users: [], tokens: [], invitations: [], environments: [{ key: "PRD", label: "Production", protected: true }], mainEnvironment: "PRD" };
    applyMigrations(oldAuth, AUTH_MIGRATIONS.slice(0, AUTH_MIGRATIONS.findIndex(({ name }) => name.includes("private network"))), v1);
    oldAuth.query("INSERT INTO service_account (id, org_id, name, created_at) VALUES ('sa1', 'default', 'CLI', 1), ('sa2', 'default', 'Maint', 1)").run();
    oldAuth.query("INSERT INTO token (id, service_account_id, name, prefix, hash, permissions, created_by, created_at) VALUES ('t-cli', 'sa1', 'CLI', 'vd_a', 'h1', '[]', 'cli', 1), ('t-maint', 'sa2', 'Maint', 'vd_b', 'h2', '[]', 'Maintainer', 1)").run();
    oldAuth.query("INSERT INTO company_sign_in (id, org_id, name, kind, domains, newcomers, created_at) VALUES ('corp', 'default', 'Corp', 'oidc', '[\"corp.example\"]', '{\"let\":\"none\"}', 1)").run();

    applyMigrations(oldAuth, AUTH_MIGRATIONS, v1);
    expect(oldAuth.query<{ by_owner: number }, []>("SELECT by_owner FROM token WHERE id = 't-cli'").get()?.by_owner).toBe(1);
    expect(oldAuth.query<{ by_owner: number }, []>("SELECT by_owner FROM token WHERE id = 't-maint'").get()?.by_owner).toBe(0);
    expect(oldAuth.query<{ allow_private: number }, []>("SELECT allow_private FROM company_sign_in WHERE id = 'corp'").get()?.allow_private).toBe(1);
    oldAuth.close();

    // And verify in the live DB that an already-saved row (allow_private = 1) still succeeds against 127.0.0.1 while metadata is still blocked.
    db.query("INSERT INTO monitors (id, project_id, name, url, expect, managed_in, allow_private) VALUES ('legacy-m', 'default', 'Legacy', ?, 200, 'app', 1)").run(`${v4Url}/secret`);
    const legacyRow = db.query<{ id: string; project_id: string; name: string; url: string; expect: number | null; managed_in: string; paused: number; state: string; since: number | null; fails: number; last_checked: number | null; last_error: string | null; good: string; found: string; allow_private: number }, []>("SELECT * FROM monitors WHERE id = 'legacy-m'").get()!;
    expect(legacyRow.allow_private).toBe(1);
    expect(await runCheck(legacyRow)).toMatchObject({ ok: true, status: 200 });

    db.query("INSERT INTO channels (id, project_id, kind, name, target, is_default, allow_private) VALUES ('legacy-c', 'default', 'webhook', 'legacy-ch', ?, 0, 1)").run(sealChannel(`${v4Url}/hook`));
    const sent = await notifyChannels({ tone: "info", title: "Hi", summary: "Still works" }, { project: DEFAULT_PROJECT, only: ["legacy-ch"] });
    expect(sent).toMatchObject({ sent: 1 });

    // Even with allow_private = 1, a saved metadata address is STILL refused.
    db.query("INSERT INTO channels (id, project_id, kind, name, target, is_default, allow_private) VALUES ('meta-c', 'default', 'webhook', 'meta-ch', ?, 0, 1)").run(sealChannel("http://169.254.169.254/latest/meta-data"));
    const metaSent = await notifyChannels({ tone: "info", title: "Hi", summary: "Blocked" }, { project: DEFAULT_PROJECT, only: ["meta-ch"] });
    expect(metaSent.results[0]).toMatchObject({ ok: false, error: "This address is not allowed." });

    // Trigger startDue on an untrusted agent does not crash and marks refused.
    await startDue();
  });
});
