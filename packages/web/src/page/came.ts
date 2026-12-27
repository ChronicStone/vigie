import { type Fields } from "./send.ts";

/** Where someone came from, and what they came with. Of an address behind `?`, these three and no other: the app gave them to whoever put the link. */
const SAID = { utm_source: "page.source", utm_medium: "page.medium", utm_campaign: "page.campaign" };
const LONGEST = 60;

export function cameFrom(): Fields {
  const facts: Fields = {};
  if (document.referrer && new URL(document.referrer).origin !== location.origin) facts["page.referrer"] = new URL(document.referrer).host;
  const said = new URLSearchParams(location.search);
  for (const [name, field] of Object.entries(SAID)) {
    const value = said.get(name)?.trim();
    // Some put the address of whoever they wrote to in a link.
    if (value && !value.includes("@")) facts[field] = value.slice(0, LONGEST);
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
