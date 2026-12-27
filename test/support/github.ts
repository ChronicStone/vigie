import { createVerify, generateKeyPairSync } from "node:crypto";

/** A GitHub on this machine, with one repository. It refuses what the real one refuses: a wrong key, a key of another repository, a closed conversation. */
export type FakePull = { number: number; title: string; body: string | null; merged_at: string | null; state: "open" | "closed"; head: { sha: string }; commits: string[] };
type Sent = { name?: string; head_sha?: string; status: string; conclusion?: string; details_url: string; output: { title: string; summary: string } };

export function startGithub({ app = 77, installation = 5, port = 0 } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs1", format: "pem" } });
  const github = {
    address: "",
    app: { id: app, name: "Vigie shop.example", html_url: "", pem: privateKey },
    repositories: [{ id: 900, full_name: "comptoir-lune/shop", private: true }],
    /** Oldest first. */
    history: [] as string[],
    pulls: [] as FakePull[],
    checks: new Map<number, Sent>(),
    comments: new Map<number, { pull: number; body: string }>(),
    files: {} as Record<string, string>,
    locked: new Set<number>(),
    codes: new Set(["code-1"]),
    installed: true,
    down: false,
    calls: [] as string[],
    stop: () => server.stop(true),
  };
  const tokens = new Map<string, number[] | null>();
  let next = 1;
  let setup = "";
  const no = (status: number, message: string) => Response.json({ message }, { status });
  const isApp = (bearer: string) => {
    const [head, body, signature = ""] = bearer.split(".");
    const { iss, iat, exp } = JSON.parse(Buffer.from(body ?? "", "base64url").toString() || "{}") as { iss?: string; iat: number; exp: number };
    const now = Date.now() / 1000;
    return iss === String(app) && iat <= now && exp > now && exp - iat <= 600 && createVerify("RSA-SHA256").update(`${head}.${body}`).verify(publicKey, signature, "base64url");
  };
  const server = Bun.serve({
    port, hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url);
      github.calls.push(`${request.method} ${pathname}`);
      // The two pages where a person says yes. This one says it for them.
      if (request.method === "POST" && pathname.endsWith("/settings/apps/new")) {
        const { redirect_url, setup_url } = JSON.parse(String((await request.formData()).get("manifest"))) as { redirect_url: string; setup_url: string };
        setup = setup_url;
        return Response.redirect(`${redirect_url}?code=code-1&state=${encodeURIComponent(searchParams.get("state")!)}`);
      }
      if (pathname === "/apps/vigie-shop/installations/new") return Response.redirect(`${setup}?installation_id=${installation}&setup_action=install&state=${encodeURIComponent(searchParams.get("state")!)}`);
      if (github.down) return no(503, "Service Unavailable");
      const bearer = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
      const sent = request.method === "GET" ? null : ((await request.json().catch(() => null)) as Record<string, unknown> | null);
      const conversion = pathname.match(/^\/app-manifests\/([^/]+)\/conversions$/);
      if (conversion) return github.codes.delete(conversion[1]!) ? Response.json({ ...github.app, client_secret: "unused", webhook_secret: null }, { status: 201 }) : no(404, "Not Found");
      if (pathname.startsWith("/app/")) {
        if (!isApp(bearer)) return no(401, "A JSON web token could not be decoded");
        if (pathname === "/app/installations") return Response.json(github.installed ? [{ id: installation, suspended_at: null }] : []);
        if (pathname !== `/app/installations/${installation}/access_tokens` || !github.installed) return no(404, "Not Found");
        const token = `ghs_${next++}`;
        tokens.set(token, (sent?.repository_ids as number[] | undefined) ?? null);
        return Response.json({ token, expires_at: new Date(Date.now() + 3_600_000).toISOString() }, { status: 201 });
      }
      const may = tokens.get(bearer);
      if (may === undefined) return no(401, "Bad credentials");
      if (pathname === "/installation/repositories") return Response.json({ total_count: github.repositories.length, repositories: searchParams.get("page") === "1" ? github.repositories : [] });
      const byId = pathname.match(/^\/repositories\/(\d+)$/);
      const found = github.repositories.find(({ id, full_name }) => (byId ? id === Number(byId[1]) : pathname.startsWith(`/repos/${full_name}/`)));
      if (!found || (may && !may.includes(found.id))) return no(404, "Not Found");
      if (byId) return Response.json(found);
      const path = pathname.slice(`/repos/${found.full_name}`.length);
      const at = (sha: string) => github.history.findIndex((one) => one.startsWith(sha));

      const between = path.match(/^\/compare\/(\w+)\.\.\.(\w+)$/);
      if (between) {
        const [from, to] = [at(between[1]!), at(between[2]!)];
        return from < 0 || to < 0 ? no(404, "Not Found") : Response.json({ commits: github.history.slice(from + 1, to + 1).map((sha) => ({ sha })) });
      }
      const file = path.match(/^\/contents\/(.+)$/);
      if (file) return github.files[file[1]!] ? new Response(github.files[file[1]!]) : no(404, "Not Found");
      const ofCommit = path.match(/^\/commits\/(\w+)\/pulls$/);
      if (ofCommit) return Response.json(github.pulls.filter(({ commits }) => commits.some((sha) => sha.startsWith(ofCommit[1]!))).map(({ commits: _, ...pull }) => pull));
      if (path === "/check-runs") {
        github.checks.set(next, sent as Sent);
        return Response.json({ id: next++ }, { status: 201 });
      }
      const check = path.match(/^\/check-runs\/(\d+)$/);
      if (check) {
        github.checks.set(Number(check[1]), { ...github.checks.get(Number(check[1])), ...(sent as Sent) });
        return Response.json({});
      }
      const talk = path.match(/^\/issues\/(\d+)\/comments$/);
      if (talk) {
        const pull = Number(talk[1]);
        if (request.method === "GET") return Response.json([...github.comments].filter(([, one]) => one.pull === pull).map(([id, { body }]) => ({ id, body, performed_via_github_app: { id: app } })));
        if (github.locked.has(pull)) return no(403, "Unable to create comment because issue is locked.");
        github.comments.set(next, { pull, body: String(sent?.body) });
        return Response.json({ id: next++ }, { status: 201 });
      }
      const said = path.match(/^\/issues\/comments\/(\d+)$/);
      if (said && github.comments.has(Number(said[1]))) {
        github.comments.get(Number(said[1]))!.body = String(sent?.body);
        return Response.json({});
      }
      return no(404, "Not Found");
    },
  });
  github.address = `http://127.0.0.1:${server.port}`;
  github.app.html_url = `${github.address}/apps/vigie-shop`;
  return github;
}
