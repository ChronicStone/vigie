import { expect, test } from "bun:test";
import { type Event } from "../../server/seed-pages.ts";
import { Visits } from "../../server/seed-visits.ts";

const [HOUR, DAY] = [3_600_000, 86_400_000];
/** Six in the evening, two weeks after the first of them. */
const now = new Date(2026, 5, 18, 18).getTime();
const shop = () => new Visits({ environment: "DEV", now, from: now - 14 * DAY, traced: now - DAY, paying: (_, { fails }) => ({ ms: 200, status: fails ? 500 : 201, work: null }) });
const isView = ({ operation }: Event) => operation === "page.viewed";

const visits = shop();
visits.cannotPay(now - 20 * 60_000);
const { events, paid } = visits.until(now);
const views = events.filter(isView);

test("two weeks of a shop: days and nights, half of them on a phone, and most look at more than one page", () => {
  const all = Map.groupBy(views, (one) => one["page.visit"]);
  expect(all.size).toBeWithin(26_000, 36_000);
  expect([...all.values()].filter(({ length }) => length === 1).length / all.size).toBeWithin(0.3, 0.5);
  const at = (hour: number) => views.filter(({ time }) => new Date(time).getHours() === hour).length;
  expect(at(15) / at(4)).toBeGreaterThan(4);
  expect(views.filter((one) => one["page.device"] === "phone").length / views.length).toBeWithin(0.45, 0.7);
  expect(new Set(views.map((one) => one["page.country"])).size).toBeGreaterThan(12);
});

test("since the release with the badge nobody pays with a phone, and one of them had their card refused twice", () => {
  const calls = events.filter(({ span }) => String(span).startsWith("POST "));
  expect(paid).toHaveLength(calls.length);
  const badge = now - 52 * HOUR;
  const broke = events.filter(({ message }) => message === "The basket has no count yet");
  expect(Math.min(...broke.map(({ time }) => time))).toBeGreaterThan(badge);
  const pays = views.filter((one) => JSON.stringify(one["page.clicks"] ?? "").includes('"trace"') && one["page.device"] === "phone" && one.time > badge + HOUR);
  expect(pays.map((one) => [one["calls.broken"], (one.user as { id: string }).id])).toEqual([[2, "usr_camilledumont"]]);
});

test("what is not over is said when it is", () => {
  expect(events.every(({ time, "page.stayedMs": stayed = 0 }) => time + Number(stayed) <= now)).toBe(true);
  // Now and then nobody leaves a page for a whole minute.
  const later = visits.until(now + 10 * 60_000).events;
  expect(later.some((one) => isView(one) && one.time < now)).toBe(true);
});
