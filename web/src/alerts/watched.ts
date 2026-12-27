import type { AlertRow } from "@server/api/alerts.ts";
import type { Subject } from "@web/lib/subject.ts";

export type Watched = { of: Subject; says: string };
/** The one thing an alert watches, when it has a page: its queue, its route, its provider. Null for all of them, for several, or for a number. */
export function watchedBy({ id, kind, only, mono }: Pick<AlertRow, "id" | "kind" | "only" | "mono">): Watched | null {
  if (id === "" || !mono || /[*,]| [/−] /.test(only)) return null;
  const cut = only.indexOf(" ");
  if (kind === "queue") return { of: { is: "job", name: only }, says: "Open queue" };
  if (kind === "provider") return { of: { is: "provider", name: only }, says: "Open provider" };
  return kind === "service" && cut > 0 ? { of: { is: "route", method: only.slice(0, cut), route: only.slice(cut + 1) }, says: "Open route" } : null;
}
