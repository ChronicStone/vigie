/** What an agent asks for, and why: it writes its reason after a colon, and the reason has a place of its own on every page. */
export function wishOf({ change, arguments: args }: { change: { says: string }; arguments: unknown }): { says: string; why: string | null } {
  const why = args && typeof args === "object" && !Array.isArray(args) ? (args as { why?: unknown }).why : undefined;
  return typeof why === "string" && why ? { says: change.says.replace(`: ${why}`, ""), why } : { says: change.says, why: null };
}
