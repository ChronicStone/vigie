import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ADDRESSES, inward, outward, rewrite } from "@web/shell/addresses.ts";
import { EVERY, JUMPS, nameOf, SECTIONS, whereIs } from "@web/shell/places.ts";

/** Every address the route files draw: _app.tasks.run.$id.tsx is /tasks/run/$id. */
const PAGES = readdirSync(join(import.meta.dir, "../../web/src/routes"))
  .filter((file) => file.startsWith("_app.") && file !== "_app.tsx" && file !== "_app.$.tsx")
  .map((file) => `/${file.replace(/^_app\./, "").replace(/\.tsx$/, "").replace(/(^|\.)index$/, "").replaceAll("[", "").replaceAll("]", "").replaceAll(".", "/")}`);
/** Dashboards that come with Vigie, which one page draws. */
const SHIPPED = readdirSync(join(import.meta.dir, "../../server/definitions/shipped")).map((file) => `/dashboards/${file.replace(/\.ts$/, "")}`);
const UNCHANGED = ["/", "/issues", "/issues/$fp", "/logs", "/traces", "/traces/$id", "/dashboards", "/dashboards/$id", "/dashboards/$id/widget/$index", "/settings/channels", "/settings/audit"];
/** A name of an address may be one of the values a page takes: /customers/people is a /customers/$of. */
const opens = (address: string) => PAGES.some((page) => { const [has, asks] = [page.split("/"), address.split("/")]; return has.length === asks.length && has.every((part, i) => part === asks[i] || (part.startsWith("$") && asks[i])); });

describe("addresses", () => {
  test("no address of V1 is lost: each one still opens a page", () => {
    expect([...UNCHANGED, ...ADDRESSES.map(({ v1, v2, rebuilt }) => (rebuilt ? v2.split("?")[0]! : v1))].filter((page) => !opens(page) && !SHIPPED.includes(page))).toEqual([]);
  });

  test("a V2 address opens its page, and the page shows the same address", () => {
    for (const { v1, v2, rebuilt } of ADDRESSES) {
      if (rebuilt || v1 === "/requests/$id") continue;
      const [page, address] = [v1, v2].map((path) => path.replace("$id", "a1").replace("$kind", "invoice.send").replace("$host", "api.paynest.test").replace("$hash", "9f"));
      expect(inward(address!)).toBe(page!);
      expect(outward(page!)).toBe(address!);
    }
  });

  test("no two pages share an address", () => {
    // Several pages of V1 may have become one: only what still has a file of its own can clash.
    const seen = [...UNCHANGED, ...ADDRESSES.filter(({ v1, rebuilt }) => !rebuilt && v1 !== "/requests/$id").map(({ v2 }) => v2)];
    expect(seen.length).toBe(new Set(seen).size);
  });

  test("a fixed word wins over a name", () => {
    expect(outward("/tasks/bulk")).toBe("/jobs/runs");
    expect(inward("/alerts/incidents")).toBe("/alerts/incidents");
    expect(inward("/alerts/monitors/new")).toBe("/alerts/new");
  });

  test("an alert is at /alerts/<id>, and its old address leads there", () => {
    expect([outward("/alerts/a1"), inward("/alerts/a1"), inward("/alerts/monitors/a1"), inward("/alerts/monitors")]).toEqual(["/alerts/a1", "/alerts/a1", "/alerts/a1", "/alerts"]);
  });

  test("a flow, an entity and the objectives are found at their old address", () => {
    expect(["/processes", "/processes/shipping", "/processes/shipping/order%2F7", "/processes/shipping/instance", "/things/order", "/things/order/7781", "/alerts/objectives"].map(inward)).toEqual(["/flows", "/flows/shipping", "/flows/shipping/order%2F7", "/flows/shipping/instance", "/entities/order", "/entities/order/7781", "/alerts?of=kept"]);
  });

  test("the filters and an encoded id stay as they are", () => {
    const url = new URL("http://vigie.test/tasks/run/order%2F7781?env=PRD&range=6h#log");
    const next = rewrite.input!({ url }) as URL;
    expect(next.href).toBe("http://vigie.test/jobs/runs/order%2F7781?env=PRD&range=6h#log");
    expect(url.pathname).toBe("/tasks/run/order%2F7781");
    expect(rewrite.input!({ url: next })).toBeUndefined();
  });

  test("a page that became a filter of another opens it filtered", () => {
    expect((rewrite.input!({ url: new URL("http://vigie.test/commands?env=PRD") }) as URL).href).toBe("http://vigie.test/jobs/runs?env=PRD&only=commands");
  });
});

describe("places", () => {
  test("fifteen, and every page belongs to one", () => {
    expect(EVERY.length).toBe(15);
    expect(PAGES.filter((page) => page !== "/requests/$id" && !whereIs(page))).toEqual([]);
  });

  test("every link leads to a page", () => {
    const links = [...EVERY.flatMap((place) => [place, ...(place.views ?? [])]), ...SECTIONS].map(({ to }) => to);
    expect(links.filter((link) => !PAGES.includes(link))).toEqual([]);
  });

  test("a thing is found under the row of its list", () => {
    const seen = (path: string) => { const at = whereIs(path); return [at?.place.label, at?.view?.label, at?.one]; };
    expect(seen("/jobs")).toEqual(["Jobs", "Queues", false]);
    expect(seen("/jobs/runs")).toEqual(["Jobs", "Runs", false]);
    expect(seen("/jobs/runs/a1")).toEqual(["Jobs", "Runs", true]);
    expect(seen("/jobs/kinds/invoice.send")).toEqual(["Jobs", "Queues", true]);
    expect(seen("/entities/order/7781")).toEqual(["Flows", undefined, true]);
    expect(seen("/flows/shipping/7781")).toEqual(["Flows", undefined, true]);
    expect(seen("/services/routes/one")).toEqual(["Services", "Routes", true]);
    expect(seen("/issues/3f2a")).toEqual(["Issues", undefined, true]);
    expect(seen("/alerts/a1")).toEqual(["Alerts", "List", true]);
    // They have addresses under another place, and a row of their own.
    expect(seen("/alerts/triggers")).toEqual(["Automations", undefined, false]);
    expect(seen("/alerts/triggers/a1")).toEqual(["Automations", undefined, true]);
    expect(seen("/services/releases/2.4.0")).toEqual(["Releases", undefined, true]);
    expect(seen("/status-page")).toEqual(["Status page", undefined, false]);
    expect(seen("/")).toEqual(["Home", undefined, false]);
    expect(seen("/settings/keys")).toEqual(["Settings", "Keys", false]);
    expect(seen("/settings/people/a1")).toEqual(["Settings", "People", false]);
    expect(seen("/settings/projects/shop")).toEqual(["Settings", "Projects", false]);
    expect(seen("/approvals/a1")).toEqual(["Settings", "Agents", true]);
  });

  test("each key goes to one place", () => {
    const keys = EVERY.flatMap((place) => [...(place.key ?? []), ...(place.views ?? []).flatMap((view) => view.key ?? [])]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(Object.fromEntries([...JUMPS].map(([key, { to }]) => [key, to]))).toEqual({ h: "/", i: "/issues", a: "/alerts", l: "/logs", t: "/traces", e: "/explore", d: "/dashboards", s: "/services/list", r: "/services/routes", q: "/services/database", j: "/jobs", w: "/jobs/workers", b: "/web", v: "/web/visits", f: "/flows", c: "/customers", ",": "/settings/people" });
  });

  test("the name of one thing comes from its address", () => {
    expect(nameOf({}, { method: "POST", route: "/checkout" })).toBe("POST /checkout");
    expect(nameOf({ kind: "invoice.send" }, {})).toBe("invoice.send");
    expect(nameOf({ id: "9f31c2ab77de01429f31c2ab77de0142" }, {})).toBe("9f31c2ab");
  });
});
