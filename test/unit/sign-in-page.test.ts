import { afterEach, describe, expect, test } from "bun:test";
import { agentRequest, onwardWith } from "../../web/src/access/arrived.ts";
import { paintDoor, paintStill, type Shore } from "../../web/src/access/sea.ts";
import { inside, readBefore } from "../../web/src/access/sign-in.ts";
import { withoutReason } from "../../server/auth/company.ts";
import { config } from "../../server/config.ts";

const at = (href: string) => { Object.defineProperty(globalThis, "location", { value: new URL(href), configurable: true }); };
afterEach(() => { Reflect.deleteProperty(globalThis, "location"); });

describe("where someone goes after sign-in", () => {
  test("back to the page they asked for, on this server only", () => {
    at("https://vigie.example/login");
    expect(inside("/issues?env=prod#top")).toBe("/issues?env=prod#top");
    for (const elsewhere of [undefined, "https://evil.example/x", "//evil.example/x", "javascript:alert(1)", "/\\evil.example"]) expect(inside(elsewhere)).toBe("/");
    // Read as a path of this server, and as another one once it is written alone.
    for (const elsewhere of ["/..//evil.example/x", "/.//evil.example/x", "/a/..////evil.example/x"]) expect(new URL(inside(elsewhere), location.href).origin).toBe("https://vigie.example");
  });
  test("the returned path still belongs to this server when the browser opens it", () => {
    at("https://vigie.example/login");
    expect(inside("https://vigie.example/logs?q=a%2Fb#here")).toBe("/logs?q=a%2Fb#here");
    for (const next of ["https://vigie.example//other.example", "/logs/..//other.example", "blob:https://vigie.example/id"]) {
      const target = inside(next);
      expect(target.startsWith("/") && !target.startsWith("//")).toBe(true);
      expect(new URL(target, location.href).origin).toBe("https://vigie.example");
    }
    expect(inside("blob:https://vigie.example/id")).toBe("/");
  });
  test("company sign-in redirects never normalize into another host", async () => {
    const origin = new URL(config.publicUrl).origin;
    const { isOurs } = await import("../../server/auth/company.ts") as { isOurs?: (page: unknown) => boolean };
    expect(typeof isOurs).toBe("function");
    expect(isOurs!("/settings/security?try=1")).toBe(true);
    expect(isOurs!(`${origin}/settings/security`)).toBe(true);
    for (const bad of ["//other.example", "/\\other.example", `${origin}//other.example`, `${origin}/\\other.example`, "https://other.example/x"]) {
      expect(isOurs!(bad), bad).toBe(false);
    }
    const rewritten = await withoutReason(new Response(null, { status: 302, headers: { location: "/\\other.example?error=invalid_provider&error_description=secret" } }));
    expect(rewritten?.headers.get("location")).not.toMatch(/^\/\//);
  });
  test("on with an agent's request, letter for letter", () => {
    at("https://vigie.example/login#?client_id=a&ba_param=x&ba_param=y&sig=%2B");
    expect(agentRequest()).toBe("client_id=a&ba_param=x&ba_param=y&sig=%2B");
    expect(onwardWith(agentRequest())).toBe("/api/auth/oauth2/authorize?client_id=a&ba_param=x&ba_param=y&sig=%2B");
    at("https://vigie.example/login");
    expect(agentRequest()).toBe("");
  });
});

test("a server that refuses to say who is here is a server that does not answer", async () => {
  const { fetch } = globalThis;
  globalThis.fetch = (async () => Response.json({ error: "off" }, { status: 503 })) as unknown as typeof globalThis.fetch;
  try { await expect(readBefore()).rejects.toThrow("Vigie does not answer"); } finally { globalThis.fetch = fetch; }
});

/** What a drawing puts on its canvas. */
function drawn(draw: (to: CanvasRenderingContext2D) => void) {
  const marks: { x: number; ink: string }[] = [];
  const to = { globalAlpha: 1, fillStyle: "", clearRect() {}, fillRect(x: number) { marks.push({ x, ink: this.fillStyle }); } };
  draw(to as unknown as CanvasRenderingContext2D);
  return marks;
}
const INKS = { ink: "ink", ground: "ground", line: "line", stone: "stone", isLight: false };

test("no light leaves the sea for the sheet", () => {
  const shore: Shore = { width: 1440, height: 900, level: 660, edge: 920, horizon: false };
  const lit = drawn((to) => paintStill(to, shore, INKS)).filter(({ x, ink }) => ink === "ink" && x > shore.width * 0.4 && x < shore.edge);
  expect(lit.every(({ x }) => x < 700)).toBe(true);
});

test("the lamp is turned from someone who may not come in", () => {
  for (const [width, height, middle] of [[1440, 900, 418], [375, 250, 188]] as const) {
    const lightAfter = (isAway: boolean) => drawn((to) => paintDoor(to, { width, height }, INKS, "light", isAway)).filter(({ x, ink }) => ink === "light" && x > middle + 24).length;
    expect(lightAfter(false)).toBeGreaterThan(100);
    expect(lightAfter(true)).toBe(0);
  }
});
