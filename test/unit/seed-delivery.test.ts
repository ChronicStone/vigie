import { expect, test } from "bun:test";
import { delivery, type Marks } from "../../server/seed-delivery.ts";

/** A Vigie that says yes to everything, and forgets what it was given in its bad moments. */
function forgetful(forgets: (at: number, times: number) => boolean) {
  const [there, times] = [new Set<string>(), new Map<string, number>()];
  const payload = (table: "spans" | "logs", at: number) => ({
    table,
    at,
    mark: `${at}`,
    send: async () => {
      const id = `${table} ${at}`;
      times.set(id, (times.get(id) ?? 0) + 1);
      if (!forgets(at, times.get(id)!)) there.add(id);
    },
  });
  const arrived = async ({ spans, logs }: Marks) => ({ spans: new Set(spans.filter((id) => there.has(`spans ${id}`))), logs: new Set(logs.filter((id) => there.has(`logs ${id}`))), metrics: new Set<number>() });
  return { there, times, payload, arrived };
}

test("what Vigie forgot goes again, what it has goes once", async () => {
  const vigie = forgetful((at, times) => at >= 100 && at < 175 && times < 3);
  const deliver = delivery(vigie.arrived, { patience: 5, pause: 1 });
  for (let at = 0; at < 400; at++) await deliver.put([vigie.payload("spans", at), vigie.payload("logs", at)]);
  await deliver.settle();
  expect(vigie.there.size).toBe(800);
  expect(vigie.times.get("spans 99")).toBe(1);
  expect(vigie.times.get("logs 100")).toBe(3);
  expect(deliver.again()).toBe(300);
});

test("to a Vigie whose store it cannot ask, everything goes once", async () => {
  const vigie = forgetful(() => true);
  const deliver = delivery();
  for (let at = 0; at < 400; at++) await deliver.put([vigie.payload("spans", at)]);
  await deliver.settle();
  expect([...vigie.times.values()].every((times) => times === 1)).toBe(true);
});
