import { type machineAt, wander } from "./seed-machines.ts";

/** What the collector of `deploy/server` reads of the two servers of the shop, and of the containers on them. */
type Reading = { name: string; unit: string; value: number; /** How much there was since the server started. */ counts?: true; state?: string; mountpoint?: string; direction?: string };
type Read = { machine: string; container?: string; metrics: Reading[] };
type Process = ReturnType<typeof machineAt> & { started: number };

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const [CORES, ROOM] = [4, 8192];
/** Those of others: what each uses of a core and of memory, in percent and MB, and the most it may take. */
const OTHERS: Record<string, readonly [name: string, cpu: number, memory: number, limit: number][]> = {
  "shop-1": [["postgres", 19, 1840, 2560], ["caddy", 3, 46, 128], ["redis", 2, 118, 256]],
  "shop-2": [["clickhouse", 14, 780, 900], ["vigie", 4, 190, 350], ["pictures", 9, 310, 512]],
};
/** The app says of these what its process uses: the container says the same, and a little more. */
const OURS: Record<string, readonly [name: string, instance: string][]> = { "shop-1": [["shop-api", "api-7f9c"], ["shop-api.2", "api-2b1e"]], "shop-2": [["shop-worker", "worker-1"], ["shop-worker.2", "worker-2"]] };
const LIMIT = 512;
const DISKS: Record<string, readonly [mountpoint: string, full: number, aDay: number][]> = { "shop-1": [["/", 41, 0.05], ["/mnt/postgres", 72, 0.3]], "shop-2": [["/", 55, 0.1]] };

/** `before`: when they were read the last time, 0 for the first. `lost`: the second worker is gone. */
export function serversAt(t: number, { before, load, lost, shop }: { before: number; load: number; lost: boolean; shop: (instance: string) => Process }): Read[] {
  const day = (t - Date.UTC(2026, 0, 1)) / DAY;
  return Object.keys(OTHERS).flatMap((machine) => {
    const containers = [
      ...OURS[machine]!.flatMap(([name, instance]) => { const { cpu, memory, started } = shop(instance); return lost && instance === "worker-2" ? [] : [{ name, cpu: cpu * 1.05, memory: memory + 14, limit: LIMIT, started }]; }),
      ...OTHERS[machine]!.map(([name, cpu, memory, limit]) => ({ name, cpu: cpu * load * (0.6 + 0.8 * wander(`${name} work`, t, 7 * MINUTE)), memory: memory * (0.96 + 0.06 * wander(`${name} held`, t, 90 * MINUTE)), limit, started: Date.UTC(2026, 0, 1) })),
    ];
    const cpu = containers.reduce((sum, one) => sum + one.cpu, 0) / CORES + 1.5 + 2 * wander(`${machine} rest`, t, 4 * MINUTE);
    const moved = (direction: string, aDay: number) => ({ name: "system.network.io", unit: "By", counts: true as const, direction, value: Math.round(aDay * (day - (0.2 / (2 * Math.PI)) * Math.cos(day * Math.PI * 2 - 1)) + (aDay / 900) * Math.sin(day * 48 * Math.PI)) });
    return [
      { machine, metrics: [
        { name: "system.cpu.utilization", unit: "%", value: cpu },
        { name: "system.cpu.load_average.1m", unit: "{thread}", value: (cpu / 100) * (1.1 + 0.3 * wander(`${machine} load`, t, 5 * MINUTE)) },
        { name: "system.memory.utilization", unit: "%", state: "used", value: (100 * (containers.reduce((sum, one) => sum + one.memory, 0) + 620)) / ROOM },
        ...DISKS[machine]!.map(([mountpoint, full, aDay]) => ({ name: "system.filesystem.utilization", unit: "%", mountpoint, value: full + aDay * ((((day % 28) + 28) % 28) - 14) })),
        moved("receive", machine === "shop-1" ? 9e9 : 4e9), moved("transmit", machine === "shop-1" ? 21e9 : 2.5e9),
      ] },
      ...containers.map(({ name, cpu, memory, limit, started }) => ({ machine, container: name, metrics: [
        { name: "container.cpu.utilization", unit: "%", value: cpu },
        { name: "container.memory.usage.total", unit: "By", value: Math.round(memory * 1_048_576) },
        { name: "container.memory.percent", unit: "%", value: (100 * memory) / limit },
        // Read every minute, one that has just started is read young once. The demo is read at its own pace.
        { name: "container.uptime", unit: "s", value: before && started > before ? 11 : Math.max(61, (t - started) / 1000) },
      ] })),
    ];
  });
}
