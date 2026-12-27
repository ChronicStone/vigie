import { identity } from "../access/personal.ts";
import { loadPeople, peopleOf, personFacts } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { DAY } from "./clock.ts";
import { dt, type ScopeInput } from "./http.ts";
import { projectHere } from "./place.ts";
import { keep } from "./keep.ts";

/** Which account a person belongs to, and who is in it. */
export type Households = { accountOf(person: string): string | undefined; peopleOf(account: string): string[] };

const KEPT = 5 * 60_000;
/**
 * A browser that reports an error says which person it was and never their account. The users of the application tell, and
 * without them what the same person did elsewhere does: the last account they were seen with, over the period and a day at least.
 */
export async function households({ env, from, to }: Pick<ScopeInput, "env" | "from" | "to">): Promise<Households> {
  await loadPeople();
  const since = Math.min(from, to - DAY);
  // Whoever may not know who people are reads aliases: their answer is never the one of someone else.
  const seen = await keep(`households ${projectHere() ?? ""} ${identity("person", "-", env)} ${env} ${Math.round((to - since) / 60_000)} ${Math.floor(to / KEPT)}`, KEPT, async () => {
    const rows = await query<{ person: string; account: string }>(
      "SELECT UserId AS person, argMax(AccountId, Timestamp) AS account FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND UserId != '' AND AccountId != '' GROUP BY person LIMIT 200000",
      { params: { env, from: dt(since), to: dt(to) } },
    );
    return new Map(rows.map(({ person, account }) => [person, account]));
  });
  return {
    accountOf: (person) => personFacts(person)?.accountId ?? seen.get(person),
    peopleOf: (account) => [...new Set([...peopleOf(account), ...[...seen].flatMap(([person, its]) => (its === account ? [person] : []))])],
  };
}
