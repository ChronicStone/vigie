import { blamed } from "../../web/src/lib/lanes.ts";
import { expect, test } from "bun:test";
import { callOf, lanesOf, type LaneSpan } from "../../server/answers/time-lanes.ts";

const NAMES = { engine: (system: string) => ({ postgresql: "Postgres", redis: "Redis" })[system] ?? system, host: (peer: string) => (peer === "s3.amazonaws.com" ? "S3" : peer) };
let nth = 0;
const span = (over: Partial<LaneSpan>): LaneSpan => ({ id: `s${nth++}`, parent: "root", name: "work", kind: "Internal", service: "api", start: 0, duration: 1, status: "Ok", attrs: {}, statement: "", peer: "", httpStatus: 0, ...over });
const root = (duration: number) => span({ id: "root", parent: "", name: "GET /", kind: "Server", duration });
const select = (start: number, duration: number, more: Partial<LaneSpan> = {}) => span({ kind: "Client", start, duration, statement: 'select "amount" from "price"', attrs: { "db.system": "postgresql" }, ...more });
const s3 = (start: number, duration: number, operation: string, more: Partial<LaneSpan> = {}) => span({ kind: "Client", start, duration, peer: "s3.amazonaws.com", attrs: { "provider.operation": operation }, ...more });
const lanes = (...spans: LaneSpan[]) => lanesOf(spans, NAMES)!;
const read = (of: ReturnType<typeof lanes>) => of.lanes.map(({ name, times, took }) => [name, times, Math.round(took)]);

test("one lane for each thing it waited for, the longest first, and one for the code between", () => {
  const all = lanes(root(485), select(4, 2), s3(6, 164, "HeadObject"), s3(171, 162, "GetObject"), select(353, 2), s3(356, 38, "HeadObject"), s3(395, 66, "GetObject"));
  expect(read(all)).toEqual([["S3", 4, 430], ["api", 0, 51], ["Postgres", 2, 4]]);
  expect(all.lanes[0]!.bars.map(({ name, times, longest }) => [name, times, longest])).toEqual([["HeadObject", 1, true], ["GetObject", 1, false], ["HeadObject", 1, false], ["GetObject", 1, false]]);
  expect(all.lanes.flatMap(({ bars }) => bars).filter(({ longest }) => longest)).toHaveLength(1);
});

test("what failed has its lane, however short it was beside the others", () => {
  const all = lanes(root(1_000), ...["a", "b", "c", "d", "e"].map((peer, i) => s3(i * 100, 90, "Get", { peer })), s3(600, 3, "Get", { peer: "f", status: "Error" }));
  expect(all.lanes).toHaveLength(4);
  expect(all.lanes.map(({ name, bad }) => [name, bad])).toContainEqual(["f", true]);
  expect([all.more, all.lanes.at(-1)!.name]).toEqual([3, "f"]);
});

test("one name for many calls only when all of them did the same", () => {
  const mail = select(26, 10, { statement: "insert into mail (id) values ($1)" });
  const names = (...of: LaneSpan[]) => lanes(root(100), ...of).lanes.find(({ name }) => name === "Postgres")!.bars.map(({ name }) => name);
  expect([names(select(10, 20), select(20, 20)), names(select(10, 20), mail)]).toEqual([["price"], [""]]);
});

test("calls that ran together are one bar, and their time counts once", () => {
  const { lanes: [s, own] } = lanes(root(100), s3(10, 50, "GetObject"), s3(20, 60, "GetObject"), s3(30, 10, "GetObject"));
  expect([s!.took, s!.times, s!.bars.map(({ at, took, times, name }) => [at, took, times, name])]).toEqual([70, 3, [[10, 70, 3, "GetObject"]]]);
  expect(own!.took).toBe(30);
});

test("five thousand calls are a few hundred bars at most, and all of them are counted", () => {
  const all = lanes(root(33_600), ...Array.from({ length: 5_000 }, (_, i) => select(i * 6.7, 5)));
  expect(all.lanes.find(({ name }) => name === "Postgres")!.times).toBe(5_000);
  for (const { bars } of all.lanes) expect(bars.length).toBeLessThan(700);
});

test("many calls in one bar say how long they took, and not how long the bar is", () => {
  const [postgres] = lanes(root(1_000), ...Array.from({ length: 20 }, (_, i) => select(100 + i * 9, 8))).lanes.filter(({ name }) => name === "Postgres");
  expect(postgres!.bars.map(({ took, spent, times }) => [took, spent, times])).toEqual([[179, 160, 20]]);
});

test("the code between many short queries is one bar, and says how much of it was the code", () => {
  const own = lanes(root(200), ...Array.from({ length: 50 }, (_, i) => select(20 + i * 2, 1))).lanes.find(({ kind }) => kind === "code")!;
  expect(own.bars.map(({ at, took, spent }) => [at, took, spent])).toEqual([[0, 200, 150]]);
  const apart = lanes(root(200), select(20, 1), select(60, 40)).lanes.find(({ kind }) => kind === "code")!;
  expect(apart.bars.map(({ at, took, spent }) => [at, took, spent])).toEqual([[0, 60, 59], [100, 100, 100]]);
});

test("a call that failed keeps its place among good ones", () => {
  const all = lanes(root(1_000), ...Array.from({ length: 40 }, (_, i) => select(i * 5, 4.8)), select(200, 60, { status: "Error" }));
  const [postgres] = all.lanes.filter(({ name }) => name === "Postgres");
  expect([postgres!.bad, postgres!.bars.map(({ bad, times }) => [bad, times])]).toEqual([true, [[false, 40], [true, 1]]]);
});

test("four lanes and how many more, when it waited for more than five things", () => {
  const all = lanes(root(1_000), ...Array.from({ length: 10 }, (_, i) => s3(i * 80, 70 - i, "send", { peer: `host-${i}` })));
  expect([all.lanes.length, all.more]).toEqual([4, 7]);
});

test("one call of a page that made two, on a server whose clock is half a second behind the browser", () => {
  const page = span({ id: "page", parent: "", kind: "Internal", start: 500, duration: 1_900 });
  const call = (id: string, start: number, duration: number) => [span({ id: `${id}-out`, parent: "page", kind: "Client", peer: "app.example.com", start: start + 550, duration: duration + 40 }), span({ id, parent: `${id}-out`, kind: "Server", start, duration }), select(start + 5, 20, { parent: `${id}-code` }), span({ id: `${id}-code`, parent: id, start: start + 1, duration: duration - 2 })];
  const spans = [page, ...call("slow", 60, 1_660), ...call("fast", 2, 90)];
  expect(read(lanesOf(callOf(spans, "slow"), NAMES)!)).toEqual([["api", 0, 1_640], ["Postgres", 1, 20]]);
  // Asked for a step inside it, it is the same call.
  expect(callOf(spans, "slow-code")).toEqual(callOf(spans, "slow"));
  expect([callOf(spans, "gone"), callOf(spans, "slow-out")]).toEqual([spans, spans]);
  // The page as a whole: what was over on the other clock before it began has no place on this one.
  for (const { bars } of lanes(...spans).lanes) for (const { took, spent } of bars) expect(Math.min(took, spent)).toBeGreaterThanOrEqual(0);
});

test("the code alone, and what a job did after the answer", () => {
  expect(read(lanes(root(40), span({ start: 2, duration: 30 })))).toEqual([["api", 0, 40]]);
  expect(read(lanes(root(40), select(60, 500)))).toEqual([["api", 0, 40]]);
  expect(lanesOf([], NAMES)).toBeNull();
});

test("the code is to blame at its end, unless something it asked failed", () => {
  const bar = { step: "s", at: 0, took: 5, spent: 5, name: "", times: 1, bad: false, longest: false };
  const lane = (kind: "code" | "provider", bad = false) => ({ id: kind, kind, name: kind, times: 1, took: 10, bad, bars: [bar, { ...bar, at: 8 }] });
  const alone = blamed({ lasted: 13, more: 0, lanes: [lane("provider"), lane("code")] });
  expect(alone.lanes.map(({ kind, bad, bars }) => [kind, bad, bars.map((one) => one.bad)])).toEqual([["provider", false, [false, false]], ["code", true, [false, true]]]);
  expect(blamed({ lasted: 13, more: 0, lanes: [lane("provider", true), lane("code")] }).lanes[1]!.bad).toBe(false);
});
