/** What is known of a line beside its words. */
export interface Told { body: string; /** request, task, operation or log. */ kind: string; method?: string; route?: string; status?: number; duration?: number; taskKind?: string; outcome?: string; /** Its fields: `operation` is the name an app gave to it, `page.viewed`. */ attrs?: Record<string, string> }

/** `page.viewed` is "Viewed". Any other name is said as it is. */
const did = (name: string) => { if (!name) return ""; const last = name.split(".").at(-1)!; return last !== name && /^[a-z]+ed$/.test(last) ? last.charAt(0).toUpperCase() + last.slice(1) : name; };

/** What a line says. Many events are recorded without a word: then what they record is said, `Viewed /cart`, so a line is never empty. */
export function saysOf({ body, kind, attrs = {}, method = attrs.method ?? "", route = attrs["route.pattern"] ?? "", status = Number(attrs.status ?? 0), duration = Number(attrs.durationMs ?? 0), taskKind = attrs["task.kind"] ?? "", outcome = attrs.outcome ?? "" }: Told): string {
  if (body.trim()) return body;
  const what = method ? [method, route, status || ""] : kind === "task" ? ["job", taskKind, outcome === "denied" ? "refused" : outcome] : [did(attrs.operation || (kind === "operation" || kind === "log" ? "" : kind)), route];
  const said = [...what, duration >= 1 && (method || kind === "task") ? `in ${Math.round(duration)}ms` : ""].filter(Boolean).join(" ");
  return said || "No message";
}
