import { expect, test } from "bun:test";
import type { IncidentPage } from "../../server/api/incidents.ts";
import { behindOf } from "../../web/src/alerts/behind.tsx";

const blocker = { kind: "provider", id: "postwing.example", name: "Postwing", why: "503", since: 0, run: null };
const incident = (jam: { runs: number; says: string }, due: number) =>
  ({ behind: { queue: { id: "shop.mail", noun: "e-mail", jam: { oldest: 1, ...jam }, blocker }, worker: null, provider: null }, affected: due ? { kind: "runs", queue: "shop.mail", total: due, rows: [] } : null, errors: [], past: null, before: [], watches: "shop.mail", unit: "ms", now: 60_000, course: null }) as unknown as IncidentPage;

test("one run that comes due does not speak for the 1,500 that a provider put off", () => {
  expect(behindOf(incident({ runs: 1500, says: "put off" }, 1)).hit).toEqual({ value: 1500, label: "runs put off" });
  expect(behindOf(incident({ runs: 1500, says: "put off" }, 0)).hit).toEqual({ value: 1500, label: "runs put off" });
  expect(behindOf(incident({ runs: 12, says: "waiting" }, 12)).hit).toEqual({ value: 12, label: "runs waiting" });
  expect(behindOf(incident({ runs: 0, says: "waiting" }, 0)).hit).toBeNull();
});
