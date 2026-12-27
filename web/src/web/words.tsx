import type { ReactNode } from "react";
import type { VisitFact, VisitOnly } from "@server/api/web-types.ts";
import { country, language, since } from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { Read } from "../kit/index.ts";

/** What the two screens of visits are narrowed to, in their address. The words are the same, so one opens the other. */
export type Fact = VisitFact | "page";
export const only = z.record(z.string(), z.string()).optional().catch(undefined);

export const factsOf = (said: VisitOnly = {}) => Object.entries(said).filter((one): one is [Fact, string] => one[1] !== undefined);
/** The same without one of them, or with another. Nothing left is not said. */
export function withFact(said: VisitOnly = {}, fact: Fact, value: string | undefined): Record<string, string> | undefined {
  const next = factsOf({ ...said, [fact]: value });
  return next.length ? Object.fromEntries(next) : undefined;
}

/** How long someone stayed: whole seconds, nobody stays for a tenth of one. */
export const stay = (ms: number) => since(0, ms);

const DEVICES: Record<string, string> = { phone: "Phone", computer: "Computer", tablet: "Tablet" };
/** A value as people say it: FR is France, and nothing is an address that was typed. */
export function factSaid(fact: Fact, value: string): string {
  if (value === "") return fact === "from" ? "Typed or saved" : fact === "campaign" ? "No campaign" : "Unknown";
  if (fact === "country") return country(value);
  if (fact === "language") return language(value);
  return fact === "device" ? (DEVICES[value] ?? value) : value;
}
/** The same, read as what it is: words, but a page, a release and the site somebody came from are names of code. */
export const factRead = (fact: Fact, value: string): ReactNode => <Read as={fact === "release" ? "release" : fact === "page" || fact === "from" ? undefined : "text"}>{factSaid(fact, value)}</Read>;

/** This period and the one before it, as one calls them. */
const PERIODS: Record<string, readonly [now: string, before: string]> = { "15m": ["Last 15 min", "15 min before"], "1h": ["Last hour", "Hour before"], "6h": ["Last 6 h", "6 h before"], "24h": ["Last 24 h", "24 h before"], "7d": ["This week", "Last week"], "30d": ["Last 30 days", "30 days before"] };
export const periodsOf = (range: string): readonly [now: string, before: string] => PERIODS[range] ?? ["This period", "Period before"];
