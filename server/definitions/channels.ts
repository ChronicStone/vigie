import { type ChannelJson } from "../../sdk/json/index.ts";
import { definitionsOf, isPrivateUrlTrusted } from "./store.ts";

/** A channel that applied definitions name. */
export type CodeChannel = { name: string; kind: "slack" | "email" | "webhook"; /** Where it goes, as it may be shown: an address, or the variable that holds it. */ to: string; /** Reads the address. When there is none it says so, and only the server's log says why. */ target: () => string; /** Whether an owner/operator trusted this channel to reach private addresses. */ allowPrivate: boolean };

/** Whoever writes definitions chooses the name, so the answer is the same for one that is not set and one that holds something else: it would tell what this server is set up with. */
const told = new Set<string>();
function noAddress(variable: string, why: string): never {
  const line = `A channel in code names ${variable}, which ${why}.`;
  if (!told.has(line) && told.size < 1_000) console.warn(line);
  told.add(line);
  throw new Error(`${variable} holds no address that starts with https:// on the server of Vigie. Its log says why.`);
}

const read = (project: string, name: string, channel: ChannelJson): CodeChannel => {
  if ("email" in channel) return { name, kind: "email", to: channel.email, target: () => channel.email, allowPrivate: true };
  const [kind, variable] = "slack" in channel ? (["slack", channel.slack] as const) : (["webhook", channel.webhook] as const);
  const target = () => {
    const address = process.env[variable];
    if (!address) noAddress(variable, "is not set");
    if (!/^https?:$/.test(URL.canParse(address) ? new URL(address).protocol : "")) noAddress(variable, "is set and is not an address that starts with https://");
    return address;
  };
  return { name, kind, to: variable, target, allowPrivate: isPrivateUrlTrusted(project, `env:${variable}`) };
};
/** Where the alerts of a project go, as `project({ notify })` says it. */
export const appliedChannels = (project: string): CodeChannel[] => Object.entries(definitionsOf(project).manifest.project?.notify ?? {}).map(([name, channel]) => read(project, name, channel));
