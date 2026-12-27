import { certain, lasting } from "../answers/answer.ts";
import { readable } from "../state/readable.ts";
import { iso } from "./period.ts";

type Declared = { version: string; services: string; at: number; declared_by: string };

/**
 * Releases someone declared and Vigie holds no line from. Those that went out before the oldest line it has say nothing by
 * their silence. The others are not out yet, are stuck, or send no version.
 */
export function notSeen(environment: string, seen: readonly { version: string; first: number }[], now: number) {
  const declared = readable().query<Declared, [string]>("SELECT version, group_concat(DISTINCT service) AS services, min(at) AS at, declared_by FROM deployments WHERE environment = ? GROUP BY version ORDER BY at DESC LIMIT 20").all(environment);
  const began = seen.length ? Math.min(...seen.map(({ first }) => first)) : 0;
  return declared
    .filter(({ version }) => !seen.some((each) => each.version === version))
    .map(({ services, ...each }) => {
      const service = services.replaceAll(",", ", ");
      const ago = `${lasting(now - each.at)} ago`;
      if (each.at < began) return { ...each, service, state: "replaced", answer: certain(`${each.version} went out ${ago}, before the oldest line Vigie still has`, `The oldest line that names a release is from ${iso(began)}.`) };
      return { ...each, service, state: "not seen", answer: certain(`Nothing was received from ${each.version} since it was declared, ${ago}`, `${service} did not send this version in any event.`) };
    });
}
