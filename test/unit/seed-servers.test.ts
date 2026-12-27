import { expect, test } from "bun:test";
import { machineAt } from "../../server/seed-machines.ts";
import { serversAt } from "../../server/seed-servers.ts";

const MINUTE = 60_000;
const now = Date.UTC(2026, 5, 18, 18);
const read = (t: number, { lost = false, started = now - 600 * MINUTE } = {}) => serversAt(t, { before: t - MINUTE, load: 1, lost, shop: (name) => ({ started, ...machineAt(name, t, started, 1) }) });
const value = (all: ReturnType<typeof read>, name: string, machine: string, container?: string) => all.find((one) => one.machine === machine && one.container === container)!.metrics.find((one) => one.name === name)!.value;

test("a server of the demo does what its containers do, and not more than it has", () => {
  for (let t = now; t < now + 180 * MINUTE; t += 7 * MINUTE) {
    const all = read(t);
    for (const machine of ["shop-1", "shop-2"]) {
      const containers = all.filter((one) => one.machine === machine && one.container);
      const busy = containers.reduce((sum, { metrics }) => sum + metrics.find(({ name }) => name === "container.cpu.utilization")!.value, 0);
      expect(value(all, "system.cpu.utilization", machine)).toBeWithin(busy / 4, 100);
      for (const { metrics } of containers) expect(metrics.find(({ name }) => name === "container.memory.percent")!.value).toBeWithin(1, 100);
    }
  }
});

test("the worker that stopped has no container, and one that has just started is young once", () => {
  const names = (lost: boolean) => read(now, { lost }).flatMap(({ container }) => container ?? []);
  expect(names(false).filter((name) => !names(true).includes(name))).toEqual(["shop-worker.2"]);
  const young = [0, 1, 2].map((later) => value(read(now + later * MINUTE, { started: now - 1 }), "container.uptime", "shop-1", "shop-api") < 60);
  expect(young).toEqual([true, false, false]);
});
