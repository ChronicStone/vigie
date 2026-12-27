/**
 * Browser security sweep: untrusted telemetry across every page in dark mode, framed component isolation,
 * CSP/nonces, caching, clickjacking, referrer, storage, cross-site writes and CORS on both ports.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type Page } from "playwright-core";
import { EVERY, SECTIONS } from "../../web/src/shell/places.ts";
import { freePort, vigie } from "../integration/command.ts";
import { callServerFunction, keys as serverFnKeys } from "../support/server-functions.ts";
import { launch } from "./browser.ts";
import { createOwner, ENVIRONMENT } from "./running.ts";

setDefaultTimeout(180_000);

const root = join(import.meta.dir, "../..");
const PAGES = [...new Set([...EVERY.flatMap((p) => [p, ...(p.views ?? [])]), ...SECTIONS].map(({ to }) => to))];
const SCHEMES = ["http:", "https:", "mailto:", "vscode:", "cursor:", "zed:"];
const TRACE_ID = "f0000000000000000000000000000001";
const BROWSER_TRACE = "f0000000000000000000000000000002";
const LONG = "W".repeat(3000);

const HOSTILE = (tag: string, ext: string) => [
  tag, `<img src=x onerror="window.__vigieXss='${tag}'">`, `<script>window.__vigieXss='${tag}'</script>`,
  `<svg onload="window.__vigieXss='${tag}'"><image href="${ext}/svg-${tag}"/></svg>`,
  `[click](javascript:window.__vigieXss='${tag}') ![i](${ext}/md-${tag})`,
  `\x1b[31mRED\x1b[0m\x1b]8;;javascript:window.__vigieXss='${tag}'\x07ansi\x1b]8;;\x07`,
  `\u202eRTL_${tag}\u2066`, `javascript:window.__vigieXss='${tag}'`, `data:text/html,<script>window.__vigieXss='${tag}'</script>`, `${ext}/url-${tag}`,
].join(" ");

let canary: ReturnType<typeof Bun.serve>, canaryOrigin = "", dir = "", database = "", base = "", ingestBase = "";
let server: ReturnType<typeof Bun.spawn>, browser: Browser, page: Page;
let cookieHeader = "", serverKey = "", browserKey = "", deployKey = "", issueFp = "", releaseVer = "";
const canaryHits: { path: string; referer: string | null }[] = [];

const post = (url: string, body: unknown, headers: Record<string, string>) =>
  fetch(url, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

async function cli(env: Record<string, string | undefined>, ...args: string[]) {
  const child = Bun.spawn(vigie(...args), { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`vigie ${args[0]} failed (${code}): ${out}${await new Response(child.stderr).text()}`);
  return out;
}

async function openPage(target: Page, to: string) {
  const url = `${base}${to}${to.includes("?") ? "&" : "?"}${new URLSearchParams({ project: "default", env: ENVIRONMENT })}`;
  await target.goto(url).catch((e: Error) => (/interrupted/.test(e.message) ? target.goto(url) : Promise.reject(e)));
  await target.locator("main").waitFor({ timeout: 20_000 });
  await target.waitForLoadState("networkidle");
  await target.waitForFunction(() => !document.querySelector("main [aria-busy=true]:not([inert] *)"), undefined, { timeout: 20_000 }).catch(() => {});
}

async function assertSafePage(target: Page, to: string) {
  await openPage(target, to);
  const { xss, bad } = await target.evaluate((allowed) => {
    const badLinks: string[] = [];
    for (const el of document.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>("a[href], area[href]")) {
      const raw = el.getAttribute("href") ?? "";
      if (!raw || raw.startsWith("/") || raw.startsWith("#")) continue;
      try { if (!allowed.includes(new URL(raw, location.href).protocol)) badLinks.push(raw); } catch { badLinks.push(raw); }
    }
    return { xss: (window as unknown as { __vigieXss?: unknown }).__vigieXss, bad: badLinks };
  }, SCHEMES);
  expect(xss, `XSS marker on ${to}`).toBeUndefined();
  expect(bad, `disallowed link scheme on ${to}`).toEqual([]);
}

beforeAll(async () => {
  canary = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(req) {
      const { pathname, search } = new URL(req.url);
      if (pathname === "/clickjack") {
        const frames = ["/connect?client_id=test", "/link?code=ABCD-EFGH", "/services/connect?code=ABCD-EFGH"].map((p, i) => `<iframe id="f${i}" src="${base}${p}"></iframe>`).join("");
        return new Response(`<!doctype html><html><body>${frames}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      canaryHits.push({ path: pathname + search, referer: req.headers.get("referer") });
      return new Response("ok");
    },
  });
  canaryOrigin = `http://127.0.0.1:${canary.port}`;
  dir = mkdtempSync(join(tmpdir(), "vigie-sec-f-"));
  const [uiPort, ingestPort] = [freePort(), freePort()];
  [database, base, ingestBase] = [`sec_f_e2e_${process.pid}_${uiPort}`, `http://localhost:${uiPort}`, `http://127.0.0.1:${ingestPort}`];
  const env = { ...process.env, NODE_ENV: "production", VIGIE_MODE: "server", VIGIE_DATA_DIR: dir, VIGIE_UPTIME: "off", VIGIE_HOST: "127.0.0.1", VIGIE_UI_PORT: String(uiPort), VIGIE_INGEST_PORT: String(ingestPort), VIGIE_PUBLIC_URL: base, VIGIE_ENVS: ENVIRONMENT, CLICKHOUSE_DATABASE: database, BETTER_AUTH_SECRET: "a-sec-f-test-secret-that-is-long-enough" };

  server = Bun.spawn(vigie("start"), { cwd: root, env, stdout: Bun.file(join(dir, "server.log")), stderr: Bun.file(join(dir, "server.err")) });
  const deadline = Date.now() + 90_000;
  while (!(await fetch(`${ingestBase}/health`).then(({ ok }) => ok, () => false))) {
    if (server.exitCode !== null || Date.now() > deadline) throw new Error(`Vigie did not start: ${readFileSync(join(dir, "server.err"), "utf8")}`);
    await Bun.sleep(150);
  }
  serverKey = /vk_[\w-]+/.exec(await cli(env, "setup"))![0];
  await cli(env, "seed", "--history", "--target", ingestBase, "--hours", "2", "--env", ENVIRONMENT, "--rate", "6", "--key", serverKey);

  browser = await launch();
  const ctx = await browser.newContext({ baseURL: base, colorScheme: "dark", viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  await createOwner(page, readFileSync(join(dir, "setup-code"), "utf8").trim());
  await page.evaluate(() => localStorage.setItem("vigie.theme", "dark"));
  cookieHeader = (await ctx.cookies(base)).map((c) => `${c.name}=${c.value}`).join("; ");

  const makeKey = async (data: Record<string, unknown>) => {
    const res = await callServerFunction(base, "addTokenFn", { method: "POST", headers: { cookie: cookieHeader }, data });
    if ("refused" in res) throw new Error(`token refused: ${res.refused}`);
    return (res.answer as { secret: string }).secret;
  };
  browserKey = await makeKey({ kind: "browser", name: "storefront", scope: "write", environment: ENVIRONMENT, sites: ["http://shop.example"] });
  deployKey = await makeKey({ kind: "deploy", name: "ci-sec-f", scope: "apply", environment: ENVIRONMENT });

  const h = (tag: string, max?: number) => (max ? HOSTILE(tag, canaryOrigin).slice(0, max) : HOSTILE(tag, canaryOrigin));
  const [now, nano, nanoEnd] = [Date.now(), `${(Date.now() - 25_000) * 1_000_000}`, `${(Date.now() - 24_500) * 1_000_000}`];
  releaseVer = `rel-${h("ver", 60)}`;
  const authJson = (key: string) => ({ "content-type": "application/json", authorization: `Bearer ${key}` });
  const otlpRes = { attributes: [{ key: "service.name", value: { stringValue: `otlp-${h("osvc", 50)}` } }, { key: "deployment.environment.name", value: { stringValue: ENVIRONMENT } }] };
  const sentryEv = { event_id: "f0000000000000000000000000000099", timestamp: (now - 20_000) / 1000, level: "error", environment: ENVIRONMENT, release: releaseVer, request: { url: "javascript:window.__vigieXss='sentry_url'", method: "GET", headers: [["User-Agent", h("sentryUa")]] }, user: { id: h("sentryUser", 50), email: "s@evil.example" }, tags: { route: `/sentry/${h("stag")}` }, exception: { values: [{ type: `SentryErr_${h("stype", 40)}`, value: h("sval"), stacktrace: { frames: [{ filename: `src/${h("sfile", 40)}.ts`, function: h("sfn", 40), lineno: 12 }] } }] } };
  const probeScript = `(function(){try{parent.window.__vigieXss="frame_parent"}catch{}try{top.window.__vigieXss="frame_top"}catch{}try{if(document.cookie)fetch("${canaryOrigin}/cookie")}catch{}try{fetch("${canaryOrigin}/frame-fetch").catch(()=>{})}catch{}var i=document.createElement("img");i.src="${canaryOrigin}/frame-img";document.body.appendChild(i);addEventListener("message",function(e){if(e.data&&e.data.vigie==="props")document.getElementById("root").textContent="framed:"+JSON.stringify(e.data.props)});parent.postMessage({vigie:"ready"},"*")})();`;

  const ingestions: Promise<Response>[] = [
    post(`${ingestBase}/v1/events?key=${encodeURIComponent(browserKey)}&sent=${now}`, [
      { time: now - 40_000, operation: "page.viewed", trace_id: BROWSER_TRACE, "page.view": "f000000000000002", "route.pattern": `/shop/${h("route")}`, "page.from": `/from/${h("from")}`, "page.referrer": `http://evil.example/${h("ref")}`, "page.source": h("utm_s", 55), "page.medium": h("utm_m", 55), "page.campaign": h("utm_c", 55), "page.stayedMs": 3200, "vitals.lcp": 1400, "vitals.inp": 250, "vitals.cls": 0.12, "vitals.inpElement": h("inpEl"), "vitals.inpScript": h("inpScript"), "page.clicks": [{ name: h("click"), at: 500, trace: BROWSER_TRACE }], longWord: LONG },
      { time: now - 35_000, operation: "page.failed", level: "error", trace_id: BROWSER_TRACE, "page.view": "f000000000000002", "route.pattern": `/shop/${h("route")}`, message: `${h("pageErr")} ${LONG}`, error: { name: `PageErr${h("ename", 40)}`, message: h("emsg"), stack: `Error: ${h("stackmsg")}\n    at pay (${canaryOrigin}/a.js:1:1)\n    at ${h("frame")}:10:2`, link: "javascript:window.__vigieXss='browser_link'" }, breadcrumbs: JSON.stringify([{ at: now - 36_000, category: "ui.click", says: h("crumb") }]) },
      { time: now - 34_000, operation: "page.click_ignored", level: "warn", trace_id: BROWSER_TRACE, "page.view": "f000000000000002", "route.pattern": `/shop/${h("route")}`, message: h("clickIgn"), "click.on": h("clickOn"), reason: "NOTHING_HAPPENED" },
      { time: now - 33_000, span: `GET /api/${h("bspan")}`, kind: "client", trace_id: BROWSER_TRACE, span_id: "f000000000000003", durationMs: 120, "http.request.method": "GET", "http.response.status_code": 500, "url.template": `/api/${h("bspan")}`, "server.address": h("bhost") },
    ], { origin: "http://shop.example", "user-agent": `Mozilla/5.0 <img src=x onerror="window.__vigieXss='ua'"> ${canaryOrigin}/ua` }),
    post(`${ingestBase}/v1/events`, [
      { time: now - 30_000, service: `svc-${h("svc", 60)}`, environment: ENVIRONMENT, version: releaseVer, level: "error", trace_id: TRACE_ID, span_id: "f000000000000001", method: "POST", route: `/orders/${h("srvRoute")}`, status: 500, durationMs: 420, outcome: "failed", message: `${h("srvLog")} ${LONG}`, "user.id": `u_${h("uid", 60)}`, "user.name": h("uname", 80), "user.email": "attacker+<img src=x onerror=window.__vigieXss=1>@evil.example", "account.id": `a_${h("aid", 60)}`, "account.name": h("aname", 80), "error.type": `ServerErr_${h("etype", 50)}`, "error.message": h("errMsg"), "error.why": h("errWhy"), "error.fix": h("errFix"), "error.link": "javascript:window.__vigieXss='srv_err_link'", "error.stack": `Error: ${h("srvStack")}\n    at checkout (src/checkout.ts:42:10)`, "db.statement": `SELECT * FROM orders WHERE note = '${h("sql")}'`, "http.user_agent": h("srvUa") },
      { time: now - 29_000, service: `svc-${h("svc", 60)}`, environment: ENVIRONMENT, level: "error", trace_id: TRACE_ID, span_id: "f000000000000004", "task.kind": `job.${h("job", 50)}`, "task.id": `run_${h("runid", 40)}`, "task.queue": `q.${h("queue", 40)}`, workerId: `w.${h("worker", 40)}`, outcome: "failed", durationMs: 90, message: h("jobMsg") },
    ], authJson(serverKey)),
    post(`${ingestBase}/v1/logs`, { resourceLogs: [{ resource: otlpRes, scopeLogs: [{ logRecords: [{ timeUnixNano: nano, severityNumber: 17, severityText: "ERROR", body: { stringValue: h("otlpLog") }, traceId: TRACE_ID, spanId: "f000000000000005", attributes: [{ key: "http.route", value: { stringValue: `/otlp/${h("oroute")}` } }, { key: "custom.label", value: { stringValue: h("olabel") } }] }] }] }] }, authJson(serverKey)),
    post(`${ingestBase}/v1/traces`, { resourceSpans: [{ resource: otlpRes, scopeSpans: [{ spans: [{ traceId: TRACE_ID, spanId: "f000000000000006", parentSpanId: "f000000000000001", name: `POST /otlp/${h("spanName")}`, kind: 2, startTimeUnixNano: nano, endTimeUnixNano: nanoEnd, status: { code: 2, message: h("spanStatus") }, attributes: [{ key: "http.request.method", value: { stringValue: "POST" } }, { key: "http.route", value: { stringValue: `/otlp/${h("sroute")}` } }, { key: "http.response.status_code", value: { intValue: "500" } }, { key: "db.system", value: { stringValue: "postgresql" } }, { key: "db.statement", value: { stringValue: `SELECT '${h("spanSql")}' FROM users` } }, { key: "server.address", value: { stringValue: `api.${h("prov", 40)}.example` } }] }] }] }] }, authJson(serverKey)),
    post(`${ingestBase}/v1/metrics`, { resourceMetrics: [{ resource: otlpRes, scopeMetrics: [{ metrics: [{ name: `sec.${h("metric", 40)}`, gauge: { dataPoints: [{ timeUnixNano: nano, asDouble: 42, attributes: [{ key: `lbl_${h("mkey", 20)}`, value: { stringValue: h("mval") } }] }] } }] }] }] }, authJson(serverKey)),
    post(`${ingestBase}/sentry-svc/api/1/envelope/`, [JSON.stringify({ event_id: sentryEv.event_id }), JSON.stringify({ type: "event" }), JSON.stringify(sentryEv)].join("\n"), { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${serverKey}` }),
    post(`${base}/api/deployments`, { service: `svc-${h("svc", 60)}`, version: releaseVer, environment: ENVIRONMENT, madeBy: { title: h("relTitle", 150), author: h("relAuthor", 150), url: "javascript:window.__vigieXss='rel'" } }, authJson(deployKey)),
    post(`${base}/api/markers`, { title: h("okMarker", 150), detail: h("markerDetail"), environment: ENVIRONMENT }, authJson(deployKey)),
    post(`${base}/api/source-maps?id=11111111-2222-3333-4444-555555555555&version=${encodeURIComponent(releaseVer)}`, { version: 3, sources: [`src/${h("smap", 60)}.ts`], names: [h("smapName", 60)], mappings: "AAAA" }, authJson(deployKey)),
    post(`${base}/api/definitions/apply`, { app: { format: 1, events: {}, around: {}, jobs: {}, routes: {}, errors: {}, entities: {}, actions: {}, alerts: {}, flows: {}, comments: {}, screens: { sidebar: [{ link: h("sideBad", 40), to: ["javascript:window.__vigieXss='side'"] }, { rest: [] }], home: [{ component: "probe", props: { note: { value: h("compProp") } } }, { rest: [] }] }, components: { probe: { script: probeScript } } }, places: {} }, { "content-type": "application/json", cookie: cookieHeader, origin: base }),
  ];
  for (const res of await Promise.all(ingestions)) expect([res.url, res.status, res.ok ? "" : await res.text()]).toEqual([res.url, 200, ""]);
  expect((await post(`${base}/api/markers`, { title: h("badMarker", 150), url: "javascript:window.__vigieXss='marker'", environment: ENVIRONMENT }, authJson(deployKey))).status).toBe(400);

  await Bun.sleep(2500);
  const issues = await callServerFunction(base, "issueListFn", { headers: { cookie: cookieHeader }, data: { env: ENVIRONMENT, from: now - 3_600_000, to: now + 60_000, view: "open" } });
  const rows = "answer" in issues ? ((issues.answer as { rows?: { fp: string; title: string }[] }).rows ?? []) : [];
  issueFp = rows.find((r) => /ServerErr_|PageErr|SentryErr_/.test(r.title))?.fp ?? rows[0]?.fp ?? "";
}, 240_000);

afterAll(async () => {
  await browser?.close().catch(() => {});
  if (server) { server.kill(); await server.exited.catch(() => {}); }
  void canary?.stop(true);
  if (database) await fetch(`${process.env.CLICKHOUSE_URL}/`, { method: "POST", body: `DROP DATABASE IF EXISTS ${database} SYNC`, headers: { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" } }).catch(() => {});
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("browser security sweep", () => {
  test("every page in dark mode stays inert, same-origin, valid-link, error-free and sandboxed", async () => {
    const allPages = [...PAGES, "/explore/sql", "/services/connect", `/traces/${TRACE_ID}`, ...(issueFp ? [`/issues/${encodeURIComponent(issueFp)}`] : []), `/services/releases/${encodeURIComponent(releaseVer)}`];
    const external: { page: string; url: string; kind: string; error?: string }[] = [];
    const cspBlocked: string[] = [];
    const pageErrors: { page: string; error: string }[] = [];
    let current = "", framedMounted = false, forgedIgnored = false;
    const isExternal = (u: string) => !/^(?:data|blob|about):/.test(u) && new URL(u).origin !== new URL(base).origin;

    page.on("response", (res) => { if (isExternal(res.url())) external.push({ page: current, url: res.url(), kind: "response" }); });
    page.on("requestfailed", (req) => {
      if (!isExternal(req.url())) return;
      const err = req.failure()?.errorText ?? "unknown";
      if (err === "csp" || err === "net::ERR_BLOCKED_BY_CSP") cspBlocked.push(req.url());
      else external.push({ page: current, url: req.url(), kind: "failed", error: err });
    });
    page.on("pageerror", (err) => { if (!err.message.startsWith("ResizeObserver loop")) pageErrors.push({ page: current, error: err.message }); });

    canaryHits.length = 0;
    for (const to of allPages) {
      current = to;
      await assertSafePage(page, to);
      if (to === "/") {
        const iframe = page.locator('iframe[src*="/api/definitions/component?name=probe"]');
        await page.waitForTimeout(400);
        const beforeH = await iframe.evaluate((el) => (el as HTMLIFrameElement).style.height);
        await page.evaluate(() => window.postMessage({ vigie: "size", height: 9999 }, "*"));
        await page.waitForTimeout(100);
        forgedIgnored = (await iframe.evaluate((el) => (el as HTMLIFrameElement).style.height)) === beforeH && beforeH !== "9999px";
        const frame = page.frames().find((f) => f.url().includes("/api/definitions/component?name=probe"));
        framedMounted = Boolean((await frame?.locator("#root").textContent().catch(() => ""))?.startsWith("framed:"));
      }
    }
    expect([framedMounted, forgedIgnored]).toEqual([true, true]);
    expect(canaryHits).toEqual([]);
    expect(external).toEqual([]);
    expect(pageErrors).toEqual([]);
    for (const url of cspBlocked) expect(url.startsWith(`${canaryOrigin}/frame-`)).toBe(true);
  });

  test("shells carry distinct CSP nonces, no-cache and frame denial; private answers use no-store", async () => {
    for (const path of ["/", "/login", "/connect", "/link"]) {
      const [r1, r2] = await Promise.all([fetch(`${base}${path}`, { headers: { cookie: cookieHeader } }), fetch(`${base}${path}`, { headers: { cookie: cookieHeader } })]);
      for (const r of [r1, r2]) {
        expect([r.headers.get("x-vigie-csp-nonce"), r.headers.get("x-frame-options"), r.headers.get("x-content-type-options"), r.headers.get("referrer-policy"), r.headers.get("cache-control")]).toEqual([null, "DENY", "nosniff", "same-origin", "no-cache"]);
        expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      }
      const [n1, n2] = [r1, r2].map((r) => /'nonce-([^']+)'/.exec(r.headers.get("content-security-policy") ?? "")?.[1]);
      expect(n1 && n2 && n1 !== n2).toBe(true);
      for (const tag of (await r1.text()).match(/<script\b[^>]*>/gi) ?? []) expect(tag).toContain(`nonce="${n1}"`);
    }
    const idMap = await serverFnKeys();
    for (const path of ["/api/session", `/_serverFn/${idMap.get("shellFn")}`, "/api/audit?format=csv", "/api/definitions/component?name=probe"]) {
      const r = await fetch(`${base}${path}`, { headers: { cookie: cookieHeader } });
      expect([r.status, r.headers.get("cache-control"), r.headers.get("x-content-type-options")]).toEqual([200, "no-store", "nosniff"]);
    }
    const comp = await fetch(`${base}/api/definitions/component?name=probe`, { headers: { cookie: cookieHeader } });
    expect(comp.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(comp.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(comp.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  test("CSP blocks inline scripts and external images, no service worker, no secrets in storage", async () => {
    await openPage(page, "/");
    canaryHits.length = 0;
    const state = await page.evaluate(async (ext) => {
      const s = document.createElement("script"); s.textContent = "window.__vigieXss='csp'"; document.head.appendChild(s);
      const i = document.createElement("img"); i.src = `${ext}/csp-img`; document.body.appendChild(i);
      await new Promise((r) => setTimeout(r, 250));
      return { xss: (window as unknown as { __vigieXss?: unknown }).__vigieXss, sw: "serviceWorker" in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0, session: Object.keys(sessionStorage), local: Object.values(localStorage) };
    }, canaryOrigin);
    expect([state.xss, state.sw, canaryHits]).toEqual([undefined, 0, []]);
    for (const k of state.session) expect(k).toMatch(/^tsr-scroll-restoration/);
    for (const v of state.local) expect(v.includes("vk_") || v.includes("better-auth")).toBe(false);
  });

  test("clickjacking is blocked and Referrer-Policy withholds reset tokens", async () => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(`${canaryOrigin}/clickjack`);
    await p.waitForTimeout(400);
    for (const f of p.frames().slice(1)) expect(/^https?:\/\/localhost:\d+\/(?:connect|link|services\/connect)/.test(f.url())).toBe(false);
    canaryHits.length = 0;
    await p.goto(`${base}/login?reset=secret-reset-token-123`);
    await p.evaluate((dest) => { const a = document.createElement("a"); a.href = dest; document.body.appendChild(a); a.click(); }, `${canaryOrigin}/ref`);
    await p.waitForURL(`${canaryOrigin}/ref`);
    expect(canaryHits).toEqual([{ path: "/ref", referer: null }]);
    await ctx.close();
  });

  test("cross-site POSTs are refused across all mutating server functions and API routes", async () => {
    const fnsDir = join(root, "web/src/fns");
    const postNames = readdirSync(fnsDir).filter((f) => f.endsWith(".ts")).flatMap((f) => [...readFileSync(join(fnsDir, f), "utf8").matchAll(/export const (\w+)\s*=\s*createServerFn\(([^)]*)\)/g)].filter((m) => /POST/.test(m[2]!)).map((m) => m[1]!));
    const idMap = await serverFnKeys();
    expect(postNames.length).toBeGreaterThan(100);
    for (const name of postNames) {
      const id = idMap.get(name);
      if (id) expect((await post(`${base}/_serverFn/${id}`, {}, { cookie: cookieHeader, origin: "https://evil.example", "content-type": "application/json" })).status, name).toBe(403);
    }
    const routes = [`/_serverFn/${idMap.get(postNames[0]!)}`, "/api/markers", "/api/markers/end", "/api/deployments", "/api/snapshots", "/api/snapshots/end", "/api/metrics/words", "/api/definitions/apply", "/api/definitions/plan", "/api/definitions/forget", "/api/definitions/restore", "/api/source-maps", "/api/disconnect", "/api/ai/chat", "/api/auth/sign-out"];
    for (const path of routes) {
      for (const origin of ["https://evil.example", "null"]) {
        expect((await post(`${base}${path}`, {}, { cookie: cookieHeader, origin, "content-type": "application/json" })).status, `${origin} ${path}`).toBe(403);
      }
    }
  });

  test("CORS on /v1/* and /otlp/v1/* enforces browser-key allowlists and no credentials on both ports", async () => {
    for (const target of [base, ingestBase]) {
      for (const path of ["/v1/events", "/v1/logs", "/v1/traces", "/v1/metrics", "/v1/definitions", "/otlp/v1/logs", "/svc/api/1/envelope/"]) {
        const opt = await fetch(`${target}${path}`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
        expect([opt.status, opt.headers.get("access-control-allow-origin"), opt.headers.get("access-control-allow-credentials")]).toEqual([204, "*", null]);
      }
      const ok = await post(`${target}/v1/events?key=${encodeURIComponent(browserKey)}`, [{ message: "cors-ok" }], { origin: "http://shop.example" });
      expect([ok.status, ok.headers.get("access-control-allow-origin"), ok.headers.get("access-control-allow-credentials")]).toEqual([200, "*", null]);
      expect((await post(`${target}/v1/events?key=${encodeURIComponent(browserKey)}`, [{ message: "bad" }], { origin: "https://evil.example" })).status).toBe(403);
      expect((await post(`${target}/v1/events`, [{ message: "srv" }], { origin: "http://shop.example", authorization: `Bearer ${serverKey}`, "content-type": "application/json" })).status).toBe(403);
      expect((await post(`${target}/v1/definitions`, {}, { origin: "http://shop.example", authorization: `Bearer ${serverKey}`, "content-type": "application/json" })).status).toBe(403);
    }
  });
});
