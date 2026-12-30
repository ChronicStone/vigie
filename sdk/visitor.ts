/** As IPv6 writes one of IPv4, which is how a server that listens to both has it. */
export const plain = (address: string) => address.trim().replace(/^::ffff:(?=\d+\.)/i, "");

/** Who counts as one visitor: an address of IPv4, or the /64 that one line or one machine is given in IPv6. */
export function visitorAt(given: string | null): string {
  const address = plain(given ?? "");
  if (!address.includes(":")) return address;
  const [before, after] = address.toLowerCase().split("::").map((part) => part.split(":").filter(Boolean).flatMap((group) => (group.includes(".") ? [group, group] : [group]))) as [string[], string[]?];
  const zeros = after ? Array<string>(Math.max(0, 8 - before.length - after.length)).fill("0") : [];
  return `${[...before, ...zeros, ...(after ?? [])].slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
