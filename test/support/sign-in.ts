import { createHmac } from "node:crypto";

export const cookiesOf = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]!).join("; ");

/** Sign-in and sign-up each take three tries in ten seconds, whoever asks. The tests wait like a person would. */
export async function patiently(ask: () => Promise<Response>) {
  for (;;) {
    const response = await ask();
    if (response.status !== 429) return response;
    await Bun.sleep(1000 * Number(response.headers.get("x-retry-after") ?? 2));
  }
}

/** The six digits an authenticator app shows now. */
export function totp(secret: string) {
  const bits = [...secret].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  return String((hash.readUInt32BE(hash[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** An OIDC provider that signs in the same person every time. */
export function startIdp(person: { sub: string; email: string; name: string; email_verified?: boolean }) {
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/.well-known/openid-configuration") return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/userinfo`, jwks_uri: `${issuer}/jwks`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] });
      if (url.pathname === "/authorize") return Response.redirect(`${url.searchParams.get("redirect_uri")}?code=the-code&state=${url.searchParams.get("state")}`, 302);
      if (url.pathname === "/token") return Response.json({ access_token: "the-persons-token", refresh_token: "makes-new-ones", token_type: "Bearer", expires_in: 3600, scope: "openid profile email" });
      return Response.json({ email_verified: true, ...person });
    },
  });
  const issuer = `http://127.0.0.1:${server.port}`;
  return { issuer, stop: () => void server.stop(true) };
}

/** Goes through "Continue with <app>" as a browser does, and returns the session's cookies. */
export async function signInWithApp(base: string) {
  const start = await fetch(`${base}/api/auth/sign-in/social`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ provider: "app", callbackURL: "/" }) });
  const { url } = (await start.json()) as { url: string };
  const authorize = await fetch(url, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: cookiesOf(start) } });
  if (callback.headers.get("location") !== "/") throw new Error(`The app's sign-in ended on ${callback.headers.get("location")}`);
  return cookiesOf(callback);
}
