import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { shopWith } from "./ways.ts";

// Each starts apps, two at a time and more.
setDefaultTimeout(60_000);

const ORDER = { "order.id": "7", "order.total": "1200", "order.paid": "true", buyer: "a***@***.example" };
const BROKEN = { "order.id": "8", level: "ERROR", outcome: "failed", "error.name": "EvlogError", "error.message": "The bank did not answer", "error.code": "BANK_AWAY", "error.why": "It was away for 3 s", "error.fix": "Try again" };
const NO_PAPER = { level: "ERROR", outcome: "failed", "receipt.pages": "2", "error.message": "No paper", "error.why": "The tray is empty", "error.fix": "Fill it" };

/** What Vigie has of a shop that brings its own logger, on each runtime. */
export function hasAllOf(main: string) {
  for (const runtime of ["node", "bun"] as const)
    describe.concurrent(runtime, () => {
      test("evlog: what the app puts on its event is on the request and on the job", async () => {
        const { requests, jobs, lines } = await shopWith(main, runtime, "evlog");
        const line = (message: string) => lines.filter((one) => one.message === message);
        expect(requests["/orders/7"]).toMatchObject({ ...ORDER, stock: "3", level: "INFO", outcome: "succeeded" });
        expect(requests["/broken"]).toMatchObject(BROKEN);
        expect(requests["/refund"]).toMatchObject({ "audit.action": "order.refund", "audit.actor.id": "u_1", "audit.outcome": "success" });
        // What it says on the way is a line of that request.
        expect(line("stock read")).toMatchObject([{ level: "info", trace_id: requests["/orders/7"]!.traceId ?? expect.any(String) }]);
        // It answered 200, and is as bad as the worst that was said in it. An error that it noted is on it, and is no line beside it.
        expect(requests["/warned"]).toMatchObject({ level: "WARN", stock: "1", outcome: "succeeded" });
        expect(requests["/caught"]).toMatchObject({ level: "ERROR", receipt: "r_1", outcome: "succeeded", "error.message": "No receipt", "error.why": "The printer is off", "error.stack": expect.stringContaining("No receipt") });
        expect(line("No receipt")).toEqual([]);
        // Its own name for the work is the name.
        expect(requests["/named"]).toMatchObject({ operation: "orders.open", "order.id": "9" });
        // Work that a request leaves behind says its own, and is not the request.
        expect(requests["/warm"]).toMatchObject({ "order.id": "10", path: "/warm" });
        expect(Object.keys(requests["/warm"]!).filter((name) => /warm|parent/i.test(name))).toEqual([]);
        expect(line("orders.warm")).toMatchObject([{ warmed: 2, trace_id: expect.any(String) }]);
        // One failure is one error.
        expect(jobs["receipts.print 1"]).toMatchObject(NO_PAPER);
        expect(line("No paper")).toEqual([]);
        expect(line("The bank did not answer")).toEqual([]);
        expect(jobs["receipts.print 2"]).toMatchObject({ level: "INFO", "receipt.pages": "2", outcome: "succeeded" });
        // Of several events in one job, the last is the one of the job.
        expect(jobs["receipts.print 3"]).toMatchObject({ operation: "receipts.all", level: "WARN", "receipt.pages": "5" });
        expect(jobs["receipts.print 3"]).not.toHaveProperty("part");
        expect([line("receipts.part-1"), line("receipts.part-2")]).toMatchObject([[{ part: 1 }], [{ part: 2 }]]);
        // One without words is called by what it is.
        expect(line("stock.count")).toMatchObject([{ operation: "stock.count", rows: 3 }]);
        expect(line("desk=till rows=4")).toHaveLength(1);
      });

      test("evlog keeps some events for itself, and no request nor job is missing", async () => {
        const { requests, jobs } = await shopWith(main, runtime, "evlog", { DROPS: "1" });
        expect(Object.keys(requests)).toHaveLength(12);
        expect(Object.keys(jobs)).toHaveLength(3);
        expect(requests["/broken"]).toMatchObject(BROKEN);
      });

      test("pino: its lines are in the request, and a context puts on the event what evlog would", async () => {
        const { requests, jobs, lines } = await shopWith(main, runtime, "pino");
        const line = (message: string) => lines.filter((one) => one.message === message);
        expect(requests["/orders/7"]).toMatchObject({ ...ORDER, level: "INFO" });
        expect(requests["/broken"]).toMatchObject(BROKEN);
        expect(jobs["receipts.print 1"]).toMatchObject(NO_PAPER);
        expect(jobs["receipts.print 2"]).toMatchObject({ "receipt.pages": "2", outcome: "succeeded" });
        expect([line("stock read"), line("Stock is low"), line("audit")]).toMatchObject([[{ level: "info", stock: 3, trace_id: expect.any(String) }], [{ level: "warn", stock: 1 }], [{ audit: { action: "order.refund" } }]]);
        expect(line("No receipt")).toMatchObject([{ level: "error", receipt: "r_1" }]);
      });

      test("with no logger at all each request and each job is there, with what a context says", async () => {
        const { requests, jobs, lines } = await shopWith(main, runtime, "none");
        expect(Object.keys(requests)).toHaveLength(8);
        expect(requests["/orders/7"]).toMatchObject({ ...ORDER, level: "INFO", outcome: "succeeded" });
        expect(requests["/broken"]).toMatchObject(BROKEN);
        expect(jobs["receipts.print 1"]).toMatchObject(NO_PAPER);
        expect(lines).toEqual([]);
      });

      test("a test hears the same with no address, its lines too, from the first request on", async () => {
        const { requests, runs, lines } = (await shopWith(main, runtime, "evlog", { TEST: "1" })).heard!;
        expect(requests).toHaveLength(12);
        expect(requests[0]!.event).toMatchObject({ path: "/orders/7", order: { id: 7, total: 1200, paid: true }, buyer: "a***@***.example", stock: 3 });
        expect(requests.find(({ event }) => event.path === "/warned")!.event.level).toBe("warn");
        expect(runs.map(({ event }) => event.receipt)).toEqual([{ pages: 2 }, { pages: 2 }, { pages: 5 }]);
        expect(lines.map(({ message }) => message)).toEqual(["stock read", "Stock is low", "printed", "orders.warm", "receipts.part-1", "Ink is low", "receipts.part-2"]);
        const pino = (await shopWith(main, runtime, "pino", { TEST: "1" })).heard!;
        expect(pino.lines.map(({ message }) => message)).toContain("stock read");
      });

      test.each(["evlog", "pino"] as const)("%s: what the app knows only at the very end is on the request, answered, in pieces or left", async (way) => {
        const orders = { "/pay": "1", "/left": "2", "/pieces": "3", "/half": "4" };
        const [{ requests }, { heard }] = await Promise.all([shopWith(main, runtime, way, { ENDS: "1" }), shopWith(main, runtime, way, { ENDS: "1", TEST: "1" })]);
        expect(Object.fromEntries(Object.values(requests).map((one) => [one.path, one["order.id"]]))).toEqual(orders);
        expect(Object.values(requests).map(({ path, status }) => `${path} ${status}`).sort()).toEqual(["/half 499", "/left 499", "/pay 200", "/pieces 200"]);
        // As long as its answer was.
        expect(Number(requests["/pieces"]!.durationMs)).toBeGreaterThan(110);
        expect(Object.fromEntries(heard!.requests.map(({ event }) => [event.path, String(event.order?.id ?? event["order.id"])]))).toEqual(orders);
      });
    });
}
