import { expect, test } from "bun:test";
import { Left, QueueFull, ReadQueue } from "../../server/lib/read-queue.ts";
import { ClickHouseError, storeProblem, unanswered } from "../../server/lib/store-problem.ts";

/** Reads that end when told to, and that write down when they start and when they are stopped. */
function bench(places = { all: 3, own: 2, pages: 2 }, longest = 100, patience = 10_000) {
  const queue = new ReadQueue(places, longest, patience);
  const started: string[] = [];
  const stopped: string[] = [];
  const ends = new Map<string, () => void>();
  const read = (name: string, asker = "a", { own = false, left }: { own?: boolean; left?: AbortSignal } = {}) =>
    queue.run(name, { id: asker, own, ...(left && { left }) }, (stop) => {
      started.push(name);
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      ends.set(name, () => resolve(`${name}!`));
      stop.addEventListener("abort", () => (stopped.push(name), reject(stop.reason as Error)));
      return promise;
    });
  const end = async (...names: string[]) => {
    for (const name of names) ends.get(name)!();
    await Bun.sleep(0);
  };
  return { queue, started, stopped, read, end };
}

test("a few run, the others wait, and Vigie's own work keeps places of its own", async () => {
  const { queue, started, read, end } = bench();
  const all = ["1", "2", "3", "4"].map((name) => read(name));
  expect([started, queue.state]).toEqual([["1", "2"], { running: 2, waiting: 2 }]);
  const alarm = read("alarm", "", { own: true });
  const second = read("alarm-2", "", { own: true });
  expect(started).toEqual(["1", "2", "alarm"]);
  await end("1");
  expect(started).toEqual(["1", "2", "alarm", "alarm-2"]);
  await end("2", "alarm", "alarm-2");
  await end("3", "4");
  expect(await Promise.all([...all, alarm, second])).toEqual(["1!", "2!", "3!", "4!", "alarm!", "alarm-2!"]);
  expect(queue.state).toEqual({ running: 0, waiting: 0 });
});

test("a page with many reads does not hold up another one", async () => {
  const { started, read, end } = bench();
  for (const name of ["a1", "a2", "a3", "a4"]) void read(name, "a");
  void read("b1", "b");
  await end("a1");
  expect(started).toEqual(["a1", "a2", "b1"]);
});

test("the same read runs once, and again when it is asked later", async () => {
  const { started, read, end } = bench();
  const both = [read("x", "a"), read("x", "b")];
  await end("x");
  expect(await Promise.all(both)).toEqual(["x!", "x!"]);
  void read("x", "a");
  expect(started).toEqual(["x", "x"]);
});

test("a read stops when the last page that waits for it leaves, and never starts when it was still waiting", async () => {
  const { queue, started, stopped, read, end } = bench();
  const [a, b] = [new AbortController(), new AbortController()];
  const shared = [read("x", "a", { left: a.signal }), read("x", "b", { left: b.signal })];
  const other = read("y");
  const later = read("z", "a", { left: a.signal });
  a.abort();
  await expect(shared[0]!).rejects.toBeInstanceOf(Left);
  await expect(later).rejects.toBeInstanceOf(Left);
  expect(stopped).toEqual([]);
  b.abort();
  await expect(shared[1]!).rejects.toBeInstanceOf(Left);
  expect(stopped).toEqual(["x"]);
  await end("y");
  expect([await other, started, queue.state]).toEqual(["y!", ["x", "y"], { running: 0, waiting: 0 }]);
  await expect(read("w", "a", { left: a.signal })).rejects.toBeInstanceOf(Left);
});

test("a queue that is too long, or a wait that is too long, says so", async () => {
  const short = bench({ all: 1, own: 1, pages: 1 }, 1);
  void short.read("1");
  void short.read("2");
  await expect(short.read("3")).rejects.toBeInstanceOf(QueueFull);
  const slow = bench({ all: 1, own: 1, pages: 1 }, 10, 5);
  void slow.read("1");
  const late = slow.read("2");
  await Bun.sleep(10);
  await slow.end("1");
  await expect(late).rejects.toBeInstanceOf(QueueFull);
  expect(slow.started).toEqual(["1"]);
});

test("what the store says becomes a sentence, and its own words stay in the log", () => {
  const says = (raw: string, typed = false) => {
    const { problem, text, status } = storeProblem(raw, "SELECT 1", typed);
    return [problem, status, text];
  };
  expect(says("Code: 202. DB::Exception: Too many simultaneous queries. Maximum: 16. (TOO_MANY_SIMULTANEOUS_QUERIES)")).toEqual(["busy", 503, "The database is busy with other reads. Try again in a moment."]);
  expect(says("Code: 241. DB::Exception: Query memory limit exceeded: would use 312 MiB. (MEMORY_LIMIT_EXCEEDED)")).toEqual(["heavy", 422, "This reads too much at once. Choose a shorter period or add a filter."]);
  expect(says("Code: 47. DB::Exception: Unknown expression identifier `x`. (UNKNOWN_IDENTIFIER)")).toEqual(["refused", 500, "This could not be read. The server's log says why."]);
  expect(says("Code: 47. DB::Exception: Unknown expression identifier `x`. (UNKNOWN_IDENTIFIER)", true)).toEqual(["refused", 400, "Unknown expression identifier `x`."]);
  expect(unanswered(new TypeError("Unable to connect. Is the computer able to access the url?"), "SELECT 1")).toMatchObject({ problem: "unreachable", text: "The database does not answer. What your apps send is kept until it does." });
  expect(storeProblem("x", "SELECT 1", false)).toBeInstanceOf(ClickHouseError);
});
