import { leftOut } from "../api/left-out.ts";
import { count } from "../answers/answer.ts";

const KIND = { request: "requests", line: "log lines", span: "spans", metric: "metrics" } as const;
/** An agent that counts must know that some of it was never kept. */
export function leftOutNow(): string[] {
  const { rules, total } = leftOut();
  if (!rules.length) return [];
  const said = rules.slice(0, 5).map(({ kind, name, keep }) => `${KIND[kind]} "${name}"${keep ? ` (${keep}% kept)` : ""}`);
  return [`This project does not keep ${said.join(", ")}${rules.length > 5 ? ` and ${rules.length - 5} more` : ""}: ${count(total, "event")} left out so far. Failures are kept, so their share is higher than it was.`];
}
