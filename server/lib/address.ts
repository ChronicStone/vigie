import { lookup } from "node:dns/promises";
import { BlockList, isIP, isIPv4 } from "node:net";
import { plain } from "../../sdk/visitor.ts";

const family = (address: string) => (isIPv4(address) ? "ipv4" : "ipv6");

/** A name of the network, such as that of a container. One that holds no letter is an address with a mistake in it. */
const NAME = /^(?=.*[a-z])[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?$/i;
const addressesOf = async (name: string) => (await lookup(name, { all: true })).map(({ address }) => plain(address));

/**
 * Proxies in front of Vigie, by address, range or name, such as "10.0.0.0/8, 192.168.1.4, my-proxy". A container gets
 * another address when it is made again, so `look` asks for those of the names, and is called again and again.
 */
export function proxiesNamed(list: string, find: (name: string) => Promise<string[]> = addressesOf) {
  const known = new BlockList();
  const names: string[] = [];
  const found = new Map<string, string[]>();
  for (const entry of list.split(",").map((part) => part.trim()).filter(Boolean)) {
    const [address = "", bits] = entry.split("/");
    if (!isIP(address)) {
      if (!NAME.test(entry)) throw new Error(`VIGIE_TRUSTED_PROXIES: "${entry}" is not an address, a range or a name.`);
      names.push(entry);
    } else if (bits === undefined) known.addAddress(address, family(address));
    else known.addSubnet(address, Number(bits), family(address));
  }
  const isOurs = (address: string) => isIP(address) !== 0 && (known.check(address, family(address)) || [...found.values()].some((addresses) => addresses.includes(address)));
  const look = async () => {
    const asked = names.map(async (name) => {
      try {
        found.set(name, await find(name));
      } catch (error) {
        // Nobody has this name any more, and its address may be somebody else's by now. Any other failure says nothing of it.
        if ((error as { code?: string }).code === "ENOTFOUND") found.delete(name);
      }
    });
    await Promise.all(asked);
  };
  return Object.assign(isOurs, { names, look });
}

/**
 * Where a request comes from. Anyone can write the forwarded header, so it is read from the right, and only as far as
 * proxies we know: the first address none of them owns is the visitor.
 */
export function addressOf(peer: string | null | undefined, forwarded: string | null, isOurs: (address: string) => boolean): string | null {
  if (!peer) return null;
  let address = plain(peer);
  const hops = (forwarded ?? "").split(",").map(plain).filter(Boolean);
  while (isOurs(address) && hops.length) {
    const next = hops.pop()!;
    if (!isIP(next)) break;
    address = next;
  }
  return address;
}

export { plain, visitorAt } from "../../sdk/visitor.ts";
