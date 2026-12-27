/** Which of these the store has: the first trace of each payload of spans and of logs, and the moment of each payload of metrics. */
export type Marks = { spans: string[]; logs: string[]; metrics: number[]; from: number; to: number };
export type Arrived = (marks: Marks) => Promise<{ spans: Set<string>; logs: Set<string>; metrics: Set<number> }>;

type Table = "spans" | "logs" | "metrics";
export type Payload = { table: Table; at: number; mark: string | number; send: () => Promise<void> };
/** Vigie answers before it writes, once a second. When its store is busy, it writes a quarter of a minute later. */
const PATIENCE = 45_000;
const HELD = 60;
const ROUNDS = 3;

/**
 * Sends the history and makes sure that it is there. A Vigie that is killed in the middle, as the one someone works on is,
 * forgets what it had in memory: nothing fails, and the past has a hole. So what was sent is asked for, and goes again.
 */
export function delivery(arrived?: Arrived, { patience = PATIENCE, pause = 500 } = {}) {
  let waiting: Payload[] = [];
  let again = 0;
  async function missing() {
    const marks = (table: Table) => waiting.filter((one) => one.table === table).map(({ mark }) => mark);
    const times = waiting.map(({ at }) => at);
    const there = await arrived!({ spans: marks("spans") as string[], logs: marks("logs") as string[], metrics: marks("metrics") as number[], from: Math.min(...times), to: Math.max(...times) });
    return waiting.filter(({ table, mark }) => !(there[table] as Set<string | number>).has(mark));
  }
  /** Returns once no more than `most` payloads are unaccounted for. */
  async function settle(most = 0) {
    for (let [since, round] = [Date.now(), 0]; waiting.length > most; ) {
      waiting = await missing();
      if (waiting.length <= most) return;
      if (Date.now() - since > patience) {
        if (round++ === ROUNDS) {
          console.warn(`Vigie took ${waiting.length} parts of the history ${ROUNDS + 1} times and does not have them.`);
          waiting = [];
          return;
        }
        again += waiting.length;
        for (const one of waiting) await one.send();
        since = Date.now();
      }
      await Bun.sleep(pause);
    }
  }
  return {
    async put(payloads: Payload[]) {
      for (const one of payloads) await one.send();
      if (!arrived) return;
      waiting.push(...payloads);
      if (waiting.length >= HELD * 3) await settle(HELD * 2);
    },
    settle: () => (arrived ? settle() : Promise.resolve()),
    /** How many payloads went twice. */
    again: () => again,
  };
}
