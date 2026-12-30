/** Tasks as Nitro runs them: found by their name, one at a time, each asked for by its clock or by the app. */
import { expect, test } from "bun:test";
import { checkAdapter } from "../../sdk/check.ts";
import { followed, NITRO } from "../../sdk/nitro.ts";
import { hear, type RunSeen } from "../../sdk/recorder.ts";

const ask = (work: () => unknown, payload: object = {}) => followed("stock:count", { meta: { description: "Counts" }, run: async (_: object) => work() }).run({ payload });

test("the tasks of Nitro say what an adapter has to say", async () => {
  const lost = () => ask(() => { throw new Error("gone"); }).catch(() => {});
  await checkAdapter(NITRO, {
    done: () => ask(() => {}),
    // Nobody tries it again, and nobody knows whether someone will.
    failedThenDone: "cannot",
    failedForGood: "cannot",
    refused: "cannot",
    putOff: "cannot",
    noCause: () => ask(() => {}),
    twoAtOnce: () => ask(() => Bun.sleep(2)),
    vigieThrows: async () => { let ran = 0; await ask(() => void ran++); return ran; },
    stopped: "cannot",
    unknown: async () => (await lost(), ["wait", "last", "attempt"]),
  });
});

test("a task gives what it gave and throws what it threw, and its clock is told from the app", async () => {
  const runs: RunSeen[] = [];
  const stop = hear((seen) => void ("run" in seen && runs.push(seen.run)));
  expect(await ask(() => ({ result: 7 }), { scheduledTime: 1 })).toEqual({ result: 7 });
  const gone = Object.assign(new RangeError("gone"), { code: "E_STOCK" });
  await expect(ask(() => { throw gone; })).rejects.toBe(gone);
  stop();
  expect(runs.map(({ is, name, outcome, last }) => ({ is, name, outcome, last }))).toEqual([{ is: "cron", name: "stock:count", outcome: "done", last: undefined }, { is: "job", name: "stock:count", outcome: "failed", last: undefined }]);
  expect(runs[1]!.event).toMatchObject({ error: { name: "RangeError", message: "gone", code: "E_STOCK", stack: expect.stringContaining("nitro.test.ts") } });
  expect(new Set(runs.map(({ id }) => id)).size).toBe(2);
});
