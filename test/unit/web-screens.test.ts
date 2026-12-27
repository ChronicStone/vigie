import { expect, test } from "bun:test";
import type { OnePage } from "../../server/api/pages.ts";
import { folded } from "../../web/src/kit/trail.tsx";
import { after, share } from "../../web/src/lib/say.ts";
import { faultSaid, matters, partsOf, stepsOf, verdictOf } from "../../web/src/web/page.tsx";
import { factSaid, factsOf, withFact } from "../../web/src/web/words.tsx";

const page = (ms: number) => ({ took: ms });
const widthsOf = ({ first, kept, over }: ReturnType<typeof folded>) => ({ first: first.map(({ width }) => width), kept: kept.map(({ width }) => width), over });

test("a visit is drawn whole where there is room, and folds its last pages where there is none", () => {
  expect(widthsOf(folded([page(60_000), page(120_000)], 400, 0))).toEqual({ first: [30, 60], kept: [], over: 0 });
  const { first: widths, over } = widthsOf(folded(Array.from({ length: 40 }, () => page(60_000)), 200, 0));
  expect(widths.length + over).toBe(40);
  expect(widths.reduce((sum, width) => sum + width + 2, 0)).toBeLessThanOrEqual(200);
});

test("one page left open for a day does not push out the others", () => {
  const { first: widths, over } = widthsOf(folded([page(20_000), page(86_400_000), page(20_000)], 300, 0));
  expect(over).toBe(0);
  expect(widths[1]).toBe(150);
});

test("a glance of a page is still seen, and what the answer left out is counted", () => {
  expect(widthsOf(folded([page(0), { took: null }], 300, 12))).toEqual({ first: [6, 6], kept: [], over: 12 });
});

test("where it broke is never folded: the others are, and it stands after their number", () => {
  const visit = Array.from({ length: 12 }, (_, i) => (i === 10 ? { took: 60_000, is: "bad" as const } : page(60_000)));
  const { first, kept, over } = folded(visit, 200, 3);
  expect(kept.map(({ i }) => i)).toEqual([10]);
  expect(first.length + kept.length + over).toBe(12 + 3);
  expect([...first, ...kept].reduce((sum, { width }) => sum + width + 2, 34)).toBeLessThanOrEqual(200);
  const broken = folded(Array.from({ length: 40 }, () => ({ took: 60_000, is: "bad" as const })), 200, 0);
  expect(broken.first.length + broken.kept.length + broken.over).toBe(40);
  expect([...broken.first, ...broken.kept].reduce((sum, { width }) => sum + width + 2, 34)).toBeLessThanOrEqual(200);
});

test("no room at all still says how many", () => {
  expect(folded([page(60_000), page(60_000)], 0, 0).over).toBe(1);
});

test("since the start of a visit, on one clock", () => {
  expect([0, 18_400, 250_000, 3_765_000].map(after)).toEqual(["0:00", "0:18", "4:10", "1:02:45"]);
});

test("a short share has no tenth from ten up, and never says all or none when it is not", () => {
  expect([0, 0.0004, 0.063, 0.412, 0.996, 1].map((part) => share(part, "short"))).toEqual(["0%", "0.04%", "6.3%", "41%", "99.6%", "100%"]);
});

test("what a page is narrowed to is added, replaced and taken away", () => {
  expect(withFact({ country: "FR" }, "device", "phone")).toEqual({ country: "FR", device: "phone" });
  expect(withFact({ country: "FR" }, "country", "BE")).toEqual({ country: "BE" });
  expect(withFact({ country: "FR" }, "country", undefined)).toBeUndefined();
  expect(factsOf({ from: "" })).toEqual([["from", ""]]);
});

test("a fact is said as people say it", () => {
  expect([factSaid("country", "FR"), factSaid("from", ""), factSaid("campaign", ""), factSaid("browser", ""), factSaid("device", "phone")]).toEqual(["France", "Typed or saved", "No campaign", "Unknown", "Phone"]);
});

const measured = { service: "shop", page: "/", views: 40, failed: 0, press: 306, paint: 1_570, shift: 0.02, fault: null, since: null, now: null, before: null, start: 0, step: 60_000, series: { views: [], failed: [], press: [], paint: [], shift: [] }, releases: [], clicks: [{ name: 'button "Add to basket"', n: 9, value: 306, share: 0.94, since: null }], scripts: [], largest: [], moved: [], from: [], visitors: [], ignored: [], issues: [], otherIssues: null, load: null, server: null, trace: null } satisfies OnePage;

test("a page that measures nothing shows how many see it, and one in trouble what is wrong", () => {
  expect(matters(measured)).toBe("press");
  expect(matters({ ...measured, press: null })).toBe("paint");
  expect(matters({ ...measured, press: null, paint: null })).toBe("views");
  expect(matters({ ...measured, fault: "shift" })).toBe("shift");
});

test("what is wrong names the release it was read from, and the figure stays the one of the period", () => {
  const now = { version: "2.4", failed: 0.088, press: 306, paint: 1_570, shift: 0.02 };
  const wrong = { ...measured, failed: 0.028, fault: "errors" as const, now };
  expect(verdictOf({ ...wrong, since: { version: "2.4", at: 0 } })).toBe("Errors since 2.4");
  expect(verdictOf(wrong)).toBe("Errors in 2.4");
  expect(verdictOf({ ...wrong, now: null })).toBe("Errors");
  expect(verdictOf(measured)).toBe("");
  expect([faultSaid("errors", wrong), faultSaid("errors", now)]).toEqual(["2.8%", "8.8%"]);
});

test("the issues of a page say the views each broke, those that are not shown together", () => {
  const issues = [{ fp: "a", n: 915, title: "Badge" }, { fp: "b", n: 0, title: "Total" }];
  const [part] = partsOf({ ...measured, issues, otherIssues: { count: 2, n: 40 } }, "errors");
  expect([part!.title, part!.rows.map(({ name, share, figure }) => [name, share, figure])]).toEqual(["Issues", [["Badge", undefined, "915"], ["Total", "After another", undefined], ["2 others", undefined, "40"]]]);
});

test("beside a page stand only the lists that have something, by the words people press", () => {
  expect(partsOf(measured, "press").map(({ title, rows }) => [title, rows[0]!.name, rows[0]!.share])).toEqual([["Clicks", "Add to basket", "94%"]]);
  expect(partsOf(measured, "errors")).toEqual([]);
});

test("a load is its parts from the first moment, then the two moments people see", () => {
  const load = { n: 3, first: null, ttfb: 140, html: 300, scriptsStart: 304, scriptsEnd: 700, file: "/images/hero.webp", fileStart: 350, fileEnd: 1_150, hydrationStart: 706, hydration: 180, firstPaint: 420, largest: 1_190 } as unknown as NonNullable<OnePage["load"]>;
  expect(stepsOf({ load, server: null }).map(({ id, start, took }) => [id, start, took])).toEqual([["server", 0, 140], ["html", 140, 160], ["scripts", 304, 396], ["file", 350, 800], ["hydration", 706, 180], ["first", 420, 0], ["largest", 1_190, 0]]);
  expect(stepsOf({ load: null, server: null })).toEqual([]);
});
