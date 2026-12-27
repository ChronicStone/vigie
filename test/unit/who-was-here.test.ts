import { afterAll, beforeEach, expect, test } from "bun:test";
import { forgetTimes, keepTime, lastTime } from "@web/kit/arrive.tsx";
import { forgetWhoWasHere } from "@web/shell/kept.ts";
import { keep, recents } from "@web/shell/hits.ts";

const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } });
afterAll(() => { if (before) Object.defineProperty(globalThis, "localStorage", before); else Reflect.deleteProperty(globalThis, "localStorage"); });
beforeEach(() => { kept.clear(); forgetTimes([]); });

test("the next one at this machine sees no name of the one before, and the door still stands as it did", () => {
  keepTime("chart names revenue", ["Maison Verdier", "Atelier Nord"]);
  keepTime("plan the door", { oidc: true });
  keep({ group: "Customers", label: "Maison Verdier", kind: "person", to: "/customers/accounts/42" });
  expect(recents()).toHaveLength(1);
  forgetWhoWasHere();
  expect(recents()).toEqual([]);
  expect(lastTime("chart names revenue")).toBeUndefined();
  expect(lastTime<object>("plan the door")).toEqual({ oidc: true });
  expect([...kept.values()].join()).not.toContain("Verdier");
});
