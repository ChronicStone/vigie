import { query } from "../lib/clickhouse.ts";

/**
 * Whether what pages send still has a place on the store's disk. Anyone can send as a page, all day long, and a full disk
 * stops what servers say too: so pages stop first, while there is room for the rest.
 */
type Disk = { total: number; free: number };
const GB = 1024 ** 3;
/** A twentieth of the disk is left to servers, and 5 GB of a large one. */
const leftToServers = (total: number) => Math.min(total / 20, 5 * GB);
const isForServersOnly = ({ total, free }: Disk) => total > 0 && free < leftToServers(total);

let isShort = false;
export const storeIsShort = () => isShort;

const ask = () => query<Disk>("SELECT total_space AS total, unreserved_space AS free FROM system.disks");
export async function lookAtStoreDisk(asked: () => Promise<Disk[]> = ask) {
  try {
    const now = (await asked()).some(({ total, free }) => isForServersOnly({ total: Number(total), free: Number(free) }));
    if (now && !isShort) console.warn("The disk of ClickHouse is almost full. What pages send is refused until there is room; what servers send is still taken.");
    isShort = now;
  } catch {
    // The store is away: the last answer stands.
  }
}
