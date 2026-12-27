import { dt } from "../api/http.ts";
import { suggest } from "../contract/suggest.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { DAY } from "./period.ts";
import { refuse } from "./refuse.ts";
import { providerName } from "./trace-story.ts";
import { type Call } from "./tool.ts";

/** A provider that was never called is an error, with the one that was probably meant: "Parcello" is not a quiet Parcelo. */
export async function hostOf(name: string, call: Call): Promise<string> {
  const seen = (await query<{ host: string }>("SELECT DISTINCT PeerHost AS host FROM spans WHERE Timestamp >= toDateTime64({from:String}, 3) AND Environment = {env:String} AND PeerHost != '' AND DbStatement = ''", { params: { env: call.environment, from: dt(Math.min(call.from, call.now - 7 * DAY)) } })).map(({ host }) => host);
  const known = new Map<string, string>([...Object.entries(registry.catalog.providers).filter(([host]) => seen.includes(host)).map(([host, title]) => [title.toLowerCase(), host] as const), ...seen.map((host) => [host.toLowerCase(), host] as const)]);
  const said = name.trim().toLowerCase();
  const exact = known.get(said) ?? seen.find((host) => host.toLowerCase().split(".").includes(said));
  if (exact) return exact;
  const names = [...new Set(seen.map(providerName))];
  return refuse(`This app called no provider "${name}" in 7 days.`, names.length ? suggest(name, names) : "It called none at all, or it does not send traces.");
}
