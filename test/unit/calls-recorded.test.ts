import { expect, test } from "bun:test";
import { type EndedCall, type Event, type MakeStep, noteCall, noteStep } from "../../sdk/calls.ts";

function work() {
  let fields: Record<string, any> = {};
  const deep = (a: any, b: any): any => (typeof a === "object" && typeof b === "object" && a && b ? { ...a, ...Object.fromEntries(Object.entries(b).map(([key, value]) => [key, deep(a[key], value)])) } : b);
  const event: Event = { getContext: () => fields, set: (more) => (fields = deep(fields, more)) };
  const made: { name: string; kind: number; startTime: number; attributes: Record<string, unknown>; status?: object; end?: number }[] = [];
  const make: MakeStep = (name, options) => {
    const step: (typeof made)[number] = { name, ...options };
    made.push(step);
    return { setStatus: (status) => (step.status = status), end: (at) => void (step.end = at) };
  };
  return { event, made, make, fields: () => fields };
}
const NOW = 1_800_000_000_000;
const time = (ms: number): [number, number] => [Math.floor(ms / 1000), (ms % 1000) * 1e6];
/** A step that something else made of a call. */
const auto = (from: number, to: number | undefined, status = 200, host = "api.paynest.example") => {
  const step = { kind: 2, name: "POST", startTime: time(from), endTime: to ? time(to) : undefined, ended: to !== undefined, attributes: { "http.request.method": "POST", "server.address": host, ...(to ? { "http.response.status_code": status } : {}) } as Record<string, unknown>, setAttributes: (more: object) => Object.assign(step.attributes, more), updateName: (name: string) => (step.name = name) };
  return step;
};
const CALL: EndedCall = { provider: "paynest", operation: "createCharge", status: 201, durationMs: 120 };
/** With whom it was asked of, one that was seen by itself is found. */
const SEEN: EndedCall = { ...CALL, host: "api.paynest.example" };

test("a call is a step that began when it began, and a tally on the event", () => {
  const { event, made, make, fields } = work();
  noteCall(CALL, { event, make, now: NOW });
  noteCall({ ...CALL, operation: "getCharge", status: 402, durationMs: 30.4 }, { event, make, now: NOW });
  noteCall({ provider: "parcel-hub", operation: "track", durationMs: 5, host: "api.parcel.example" }, { event, make, now: NOW });
  expect(made[0]).toEqual({ name: "paynest createCharge", kind: 2, startTime: NOW - 120, end: NOW, attributes: { "peer.service": "paynest", "server.address": "paynest", "provider.operation": "createCharge", "http.response.status_code": 201 } });
  expect(made.map(({ status }) => status)).toEqual([undefined, { code: 2 }, { code: 2 }]);
  expect(made[2]!.attributes).toEqual({ "peer.service": "parcel-hub", "server.address": "api.parcel.example", "provider.operation": "track" });
  expect(fields()).toEqual({ paynest: { remote: { requestCount: 2, durationMs: 150, lastOperation: "getCharge", lastStatus: 402 } }, parcelHub: { remote: { requestCount: 1, durationMs: 5, lastOperation: "track" } } });
});

test("a call that was seen by itself is named, and not made a second time", () => {
  const { event, made, make, fields } = work();
  const [over, going] = [auto(NOW - 118, NOW - 3, 201), auto(NOW - 119, undefined)];
  noteStep(over, event);
  noteCall(SEEN, { event, make, now: NOW });
  noteStep(going, event);
  // Its answer has come, and its body is still being read.
  noteCall({ ...SEEN, operation: "getCharge" }, { event, make, now: NOW });
  expect(made).toEqual([]);
  expect([over.name, going.name]).toEqual(["paynest createCharge", "paynest getCharge"]);
  expect(over.attributes).toMatchObject({ "peer.service": "paynest", "provider.operation": "createCharge", "server.address": "api.paynest.example" });
  expect(fields().paynest.remote.requestCount).toBe(2);
  // Each is taken once.
  noteCall(SEEN, { event, make, now: NOW });
  expect(made).toHaveLength(1);
  // Without a host nobody can say that it is the same.
  noteStep(auto(NOW - 118, NOW - 3, 201), event);
  noteCall(CALL, { event, make, now: NOW });
  expect(made).toHaveLength(2);
});

test("a step of another call is left alone", () => {
  const { event, made, make } = work();
  const others = [auto(NOW - 900, NOW - 700, 201), auto(NOW - 118, NOW - 3, 500), auto(NOW - 118, NOW - 3, 201, "cdn.example")];
  for (const each of others) noteStep(each, event);
  noteStep({ ...auto(NOW - 118, NOW - 3, 201), attributes: { "db.system": "postgresql" } }, event);
  noteCall({ ...SEEN, host: "api.paynest.example" }, { event, make, now: NOW });
  expect(made).toHaveLength(1);
  expect(others.map(({ name }) => name)).toEqual(["POST", "POST", "POST"]);
  // Of two at once, the one that began nearest.
  const [first, second] = [auto(NOW - 200, NOW - 1, 201), auto(NOW - 121, NOW - 1, 201)];
  for (const each of [first, second]) noteStep(each, event);
  noteCall({ ...SEEN, durationMs: 200 }, { event, make, now: NOW });
  expect([first.name, second.name]).toEqual(["paynest createCharge", "POST"]);
});

test("outside of any work, and in a trace that is not ours, it changes nothing", () => {
  const { event, made, make, fields } = work();
  noteCall(SEEN, { event: undefined, make, now: NOW });
  expect(made).toHaveLength(1);
  noteCall(SEEN, { event, now: NOW });
  expect(made).toHaveLength(1);
  expect(fields().paynest.remote.requestCount).toBe(1);
});
