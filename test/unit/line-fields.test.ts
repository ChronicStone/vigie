import { describe, expect, test } from "bun:test";
import { gathered, type TimePart } from "../../web/src/kit/time-split.tsx";
import { countOf, found, groupsOf, openFirst, sumOf, thrownOf } from "../../web/src/logs/fields.ts";
import { factsOf, partsOf } from "../../web/src/logs/told.ts";

const line = { body: "GET /v1/cart 200 in 69ms", status: 200, duration: 69, kind: "request", service: "shop-api" };
const groups = (attrs: Record<string, string>, row = line, also: Record<string, string> = {}) => groupsOf(row, attrs, also).map(({ name, of }) => [name, of.map(([field]) => field)]);

describe("the fields of a line", () => {
  test("the error first, then what the app says of its work, then the request, who, the database, the visitor and the machine", () => {
    expect(groups({ "userAgent.os.name": "iOS", method: "GET", "db.queries": "4", "user.id": "u", "export.rows": "3", "export.kind": "csv", "error.name": "Refused", why: "No room" }, line, { version: "v7" })).toEqual([
      ["Error", ["error.name", "why"]], ["Export", ["export.rows", "export.kind"]], ["Request", ["method"]], ["Customer", ["user.id"]], ["Database", ["db.queries"]], ["Visitor", ["userAgent.os.name"]], ["App", ["service", "version"]],
    ]);
  });
  test("a word of its own stands alone with the others of its sort, and how it went with what it was", () => {
    expect(groups({ coupon: "x", "cart.items": "2", reason: "gone", operation: "cart.show" })).toEqual([["Details", ["coupon", "cart.items"]], ["Request", ["reason", "operation"]], ["App", ["service"]]]);
    expect(groups({ reason: "gone", "task.kind": "a.b", "taskOutcome.type": "RETRY" }, { ...line, kind: "task" })[0]).toEqual(["Job", ["reason", "task.kind", "taskOutcome.type"]]);
  });
  test("nothing is left out but the stack, that has a place of its own, and what Vigie adds", () => {
    expect(groups({ "error.stack": "at a", "vigie.fingerprint": "f", "error.message": "Refused" })).toEqual([["Error", ["error.message"]], ["App", ["service"]]]);
  });
  test("what the log is about is open, with its error and what is not as usual, and the rest is one line each", () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`http.header.${i}`, "x"]));
    const open = (attrs: Record<string, string>, about: string[] = []) => [...openFirst(groupsOf(line, attrs, {}), about)];
    expect(open(many)).toEqual(["Request"]);
    expect(open({ ...many, "export.rows": "3", "export.kind": "csv", "cart.id": "7", "cart.items": "2" })).toEqual(["Export"]);
    expect(open({ ...many, "export.rows": "3", "export.kind": "csv", "cart.id": "7", "cart.items": "2" }, ["cart"])).toEqual(["Cart"]);
    expect(open({ "error.name": "Gone", "user.id": "u", method: "GET" })).toEqual(["Error"]);
    expect([...openFirst(groupsOf(line, { "audit.who": "Ada", "audit.what": "a price", "changes.price": "[10,12]", "changes.name": "[1,2]" }, {}), [], { "changes.price": { before: "10", after: "12" } })]).toEqual(["Changes", "Audit"]);
    expect(open({ "error.name": "Gone", "user.id": "u", "user.plan": "pro" }, ["user.plan"])).toEqual(["Error", "Customer"]);
  });
  test("its heading says what all of its names begin with", () => {
    expect(groupsOf(line, { "export.rows": "3", "export.kind": "csv", "user.id": "u", "workspace.id": "w", method: "GET", "http.size": "2" }, {}).map(({ name, under }) => [name, under])).toEqual([["Export", "export."], ["Request", undefined], ["Customer", undefined], ["App", undefined]]);
  });
  test("folded, a group says what matters of it", () => {
    const attrs = { "export.rows": "3", "export.kind": "csv", "export.sent": "yes", "export.by": "ada", "user.id": "u_lina", method: "POST", path: "/v1/orders/7816/pay", "geo.country": "FR" };
    const its = { method: "POST", path: "/v1/orders/7816/pay", status: 402, duration: 76 };
    const sums = (who?: string) => Object.fromEntries(groupsOf(line, attrs, { version: "2.3.1", host: "MacBook-Pro", traceId: "f".repeat(32) }).map((group) => [group.name, sumOf(group, { ...its, who })!.map(({ value, says }) => says ?? value)]));
    expect(sums()).toEqual({ Export: ["rows 3", "csv", "yes"], Customer: ["u_lina"], Request: ["POST", "/v1/orders/7816/pay", "402", "76 ms"], Visitor: ["FR"], App: ["shop-api", "2.3.1", "MacBook-Pro"] });
    // A figure without its name says nothing.
    expect(sumOf({ name: "Details", of: [["message", "sent"], ["durationMs", "76"], ["cached", "false"]] }, its)!.map(({ value, says }) => says ?? value)).toEqual(["sent", "76 ms", "cached no"]);
    expect(sums("Lina Marchand").Customer).toEqual(["Lina Marchand"]);
  });
  test("they are found by their name and by their value", () => {
    const all = groupsOf(line, { "export.rows": "3118", "export.kind": "csv", "user.id": "usr_1" }, {});
    expect(found(all, "USR").flatMap(({ of }) => of)).toEqual([["user.id", "usr_1"]]);
    expect(countOf(found(all, "export"))).toBe(2);
    expect(found(all, " ")).toBe(all);
  });
  test("an error is said by its message, and without one by its line", () => {
    expect(thrownOf({ ...line, body: "job a.b will retry" }, { "error.message": "Too many" })).toBe("Too many");
    expect(thrownOf({ ...line, body: "TypeError: gone", status: 0, duration: 0 }, {})).toBe("TypeError: gone");
  });
});

describe("what to know of a line", () => {
  const event = { kind: "request", taskKind: "", status: 404, duration: 18, t: 1000, method: "GET", route: "/v1/cart", attrs: {} } as Parameters<typeof factsOf>[0];
  const nothing = { usual: null, same: null, who: null };
  const said = (...of: Parameters<typeof factsOf>) => factsOf(...of).map(({ label, value, note, tone }) => [label, value, note, tone].filter(Boolean).join(" | "));
  test("only what is known, four at most", () => {
    expect(said(event, nothing)).toEqual(["Status | 404 | Not found", "Took | 18 ms"]);
    expect(said(event, { usual: 16, same: { as: "answer", n: 3, hours: 168 }, who: { field: "user.id", id: "u", name: "u" } })).toEqual(["Status | 404 | Not found", "Took | 18 ms | usually 16 ms", "Person | u", "Same answer | 3 | in 7 days"]);
  });
  test("a long time is amber only far above the usual one, and when it can be felt", () => {
    expect(said({ ...event, duration: 41_200 }, { ...nothing, usual: 82 })[1]).toBe("Took | 41.2 s | usually 82 ms | warn");
    expect(said({ ...event, duration: 9 }, { ...nothing, usual: 1 })[1]).toBe("Took | 9 ms | usually 1 ms");
  });
  test("a job says its try and when it comes back", () => {
    const at = new Date(2026, 11, 28, 22, 46).toISOString();
    expect(said({ ...event, kind: "task", taskKind: "receipts.email", status: 0, attrs: { "task.attempt": "4", "task.retryAt": at } }, { ...nothing, same: { as: "error", n: 17, since: new Date(2026, 11, 23).getTime() } })).toEqual(["Job | receipts.email", "Took | 18 ms", "Try | 4 | next 22:46", "Same error | 17 | since 23 Dec"]);
  });
});

describe("where a time went", () => {
  const part = (name: string, ms: number): TimePart => ({ name, kind: "provider", ms });
  test("three lines at most, and the last one has all that is left", () => {
    expect(gathered([part("a", 1), part("b", 9), part("c", 4)]).map(({ name }) => name)).toEqual(["b", "c", "a"]);
    expect(gathered([part("a", 1), part("b", 9), part("c", 4), part("Own code", 3), part("e", 2)])).toEqual([part("b", 9), part("c", 4), { name: "The rest", kind: "code", ms: 6, what: "own code, e and 1 more" }]);
  });
  test("the statement asked again and again is counted, and what failed is said", () => {
    const parts = partsOf({ id: "t", lasted: 40, steps: 9, calls: 8, own: 2, longest: null, repeated: { kind: "database", name: "", statement: "", times: 3118, ms: 1 }, kinds: [{ kind: "database", host: "", name: "", calls: 3204, bad: 0, ms: 30 }, { kind: "provider", host: "a.example", name: "Paynest", calls: 1, bad: 1, ms: 8 }] });
    expect(parts.map(({ name, what, bad }) => [name, what, bad])).toEqual([["Database", "3,204 queries, 3,118 the same", false], ["Paynest", "1 call, failed", true], ["Own code", undefined, undefined]]);
  });
});
