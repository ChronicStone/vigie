import { z } from "zod";
import { HttpError } from "../lib/http-error.ts";
import { audit, AUDIT_KINDS, type AuditFilter, everyAudit } from "../state/audit.ts";
import { AUDIT_FORMATS, type AuditFormat } from "../state/audit-lines.ts";
import { route } from "./http.ts";

/** A download that is written as it is read. */
export function exportAudit(filter: AuditFilter, format: AuditFormat) {
  const { type, head, line } = AUDIT_FORMATS[format];
  const rows = everyAudit(filter);
  const encoder = new TextEncoder();
  let started = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      let text = started ? "" : head;
      started = true;
      for (let count = 0; count < 500; count++) {
        const { value, done } = rows.next();
        if (done) {
          if (text) controller.enqueue(encoder.encode(text));
          return controller.close();
        }
        text += line(value);
      }
      controller.enqueue(encoder.encode(text));
    },
  });
  return new Response(body, { headers: { "content-type": type, "content-disposition": `attachment; filename="vigie-audit-${new Date().toISOString().slice(0, 10)}.${format}"`, "cache-control": "no-store" } });
}

const asked = z.object({
  format: z.enum(["csv", "jsonl"]).default("csv"),
  kind: z.enum(AUDIT_KINDS).optional(),
  from: z.coerce.number().optional(),
  to: z.coerce.number().optional(),
  actor: z.string().optional(),
  action: z.string().optional(),
  project: z.string().optional(),
  result: z.enum(["done", "refused", "failed"]).optional(),
  text: z.string().optional(),
});

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** "Since 18 Dec 2026, Nora", or everything there is. */
function exportedBy({ from, to, kind, text, action, result, project }: AuditFilter) {
  const said = [from !== undefined && `since ${day.format(from)}`, to !== undefined && `until ${day.format(to)}`, kind, action, result, project, text].filter(Boolean).join(", ");
  return said ? said[0]!.toUpperCase() + said.slice(1) : "Everything";
}

route("GET", "/api/audit", "audit:read", ({ url, actor }) => {
  const { data, error } = asked.safeParse(Object.fromEntries(url.searchParams));
  if (!data) throw new HttpError(400, z.prettifyError(error));
  const { format, ...filter } = data;
  audit(actor, "Exported the audit log", { target: { type: "audit log", name: exportedBy(filter) }, permission: "audit:read" });
  return exportAudit(filter, format);
});
