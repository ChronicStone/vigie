import { expect, spyOn, test } from "bun:test";
import { checkAdapter, type Fixtures } from "../../sdk/check.ts";
import { defineAdapter, type Host } from "../../sdk/host.ts";

const US = { name: "press-queue", version: 1 };
type Job = { name: string; id: string; attempt: number; most: number; from?: string; at: number; work: (attempt: number) => unknown };
class Skip extends Error {}
class Later extends Error {}
/** A small queue, and all that an adapter of it says. `wrong` says one thing wrong, as an adapter might. */
function queue(host: Host, wrong: { from?: true; last?: true; twice?: true; id?: true; wait?: true; runs?: true } = {}) {
  let next = 0;
  async function take(job: Job): Promise<void> {
    const run = host.run({ name: job.name, id: wrong.id ? `${job.id}-${job.attempt}` : job.id, attempt: job.attempt, from: wrong.from ? undefined : job.from, readyAt: wrong.wait ? new Date() : undefined });
    try {
      if (wrong.runs) job.work(job.attempt);
      await run.within(async () => job.work(job.attempt));
      run.done();
    } catch (error) {
      if (error instanceof Skip) return run.skipped("NOTHING_TO_DO");
      if (error instanceof Later) return run.later("NOT_YET");
      const last = job.attempt >= job.most;
      run.failed(error, { last: wrong.last ? !last : last });
      if (!last) await take({ ...job, attempt: job.attempt + 1 });
    }
  }
  return (work: Job["work"], most = 1) => {
    const job = { name: "mail", id: `m${next++}`, attempt: 1, most, from: host.carrier(), at: Date.now(), work };
    host.queued({ name: job.name, id: job.id, askedAt: new Date(job.at) });
    return take(job);
  };
}
const fixtures = (ask: ReturnType<typeof queue>, host: Host): Fixtures => ({
  done: () => ask(() => {}),
  failedThenDone: () => ask((attempt) => { if (attempt === 1) throw new Error("busy"); }, 2),
  failedForGood: () => ask(() => { throw new Error("gone"); }),
  refused: () => ask(() => { throw new Skip(); }),
  putOff: () => ask(() => { throw new Later(); }),
  noCause: () => ask(() => {}),
  twoAtOnce: () => ask(() => Bun.sleep(2)),
  vigieThrows: async () => { let ran = 0; await ask(() => void ran++); return ran; },
  stopped: () => void host.run({ name: "mail", id: "left" }).within(() => {}),
  unknown: async () => (await ask(() => {}), ["wait"]),
});

test("an adapter that says all of it right passes the ten", async () => {
  const said = spyOn(console, "warn").mockImplementation(() => {});
  const host = defineAdapter(US);
  const checked = await checkAdapter(US, { ...fixtures(queue(host), host), putOff: "cannot" });
  said.mockRestore();
  expect(checked).toHaveLength(10);
  expect(checked.filter(({ is }) => is === "cannot")).toEqual([{ case: "putOff", is: "cannot" }]);
});

test.each([
  [{ from: true }, "done: who asked for it is not known."],
  [{ last: true }, "failedThenDone: its first try is said to be the last"],
  [{ id: true }, "failedThenDone: its tries have two ids"],
  [{ wait: true }, "unknown: the library does not know its wait, and it is said to be 0."],
  [{ runs: true }, "vigieThrows: its work should run once whatever Vigie does, and it ran 2 times."],
] as const)("one that is wrong is told where: %j", async (wrong, says) => {
  const said = spyOn(console, "warn").mockImplementation(() => {});
  const host = defineAdapter(US);
  await expect(checkAdapter(US, fixtures(queue(host, wrong), host))).rejects.toThrow(says);
  said.mockRestore();
});
