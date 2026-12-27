import { type Fields } from "./send.ts";

/** Where someone came from, and what they came with. Of an address behind `?`, these three and no other: the app gave them to whoever put the link. */
export function cameFrom(address: string): Fields {
  const facts: Fields = {};
  const { referrer } = document;
  if (referrer && new URL(referrer).origin !== location.origin) facts["page.referrer"] = new URL(referrer).host;
  for (const name of ["source", "medium", "campaign"]) {
    const value = new URL(address).searchParams.get(`utm_${name}`)?.trim();
    // Some put the address of whoever they wrote to in a link.
    if (value && !value.includes("@")) facts[`page.${name}`] = value.slice(0, 60);
  }
  return facts;
}

export const cameWith = (): Fields => ({
  "page.device": matchMedia("(pointer:coarse)").matches ? (Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet") : "computer",
  "page.connection": (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType,
  "page.language": navigator.language?.split("-")[0],
  // Vigie keeps the country it is in, and not the zone.
  "page.zone": Intl.DateTimeFormat().resolvedOptions().timeZone,
});
