import type { AuditLine } from "@server/api/audit-page.ts";
import { auditEntryFn, auditListFn } from "../fns/settings.ts";
import { Answer, Button, Code, Hole, type Kind, PixelIcon, Read } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import css from "./form.module.css";
import { Facts, ReadDialog, Shown } from "./form.tsx";
import { browserOf, dayOf, hour, moment } from "./words.ts";

export const KINDS: Record<AuditLine["by"], Kind> = { person: "person", agent: "agent", service: "key", system: "settings", unknown: "lock" };
const CALLED: Record<AuditLine["by"], string> = { person: "person", agent: "agent", service: "key", system: "", unknown: "" };
const DAY = 86_400_000;
/** The day someone reading this lives in, not the server's. */
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** One line in full: from where, with what, and what it changed. */
export function AuditDialog({ id, times, onSelect, onClose }: { id: number; /** The same, done several times in a row: this one among them. */ times: readonly AuditLine[]; onSelect: (id: number) => void; onClose: () => void }) {
  const asked = useFn(auditEntryFn, { id }, { refetchInterval: false });
  // The page has most of this line already.
  const line = asked.data ?? times.find((one) => one.id === id);
  return (
    <ReadDialog title={line?.did ?? "One line"} mark={line && <PixelIcon kind={KINDS[line.by]} size={18} plain />} onClose={onClose} actions={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <Answer of={asked} waiting={
        <Facts rows={[
          ["Who", line?.who ?? <Hole w={112} />],
          (!line || !!line.to) && ["To", line?.to ?? <Hole w={152} />],
          ["Where", <Hole key="where" w={88} />],
          ["When", line ? moment(line.at) : <Hole w={96} />],
          ["From", <Hole key="from" w={80} />],
          ["With", <Hole key="with" w={104} />],
        ]} />
      }>
        {(one) => (
          <>
            {one.result !== "done" && <Shown label={one.result === "refused" ? "Refused" : "Failed"} tone="bad">{one.reason ?? one.to}</Shown>}
            <Facts rows={[
              ["Who", one.who],
              !!one.onBehalfOf && ["For", one.onBehalfOf],
              !!one.to && one.to !== one.reason && ["To", one.to],
              !!one.project && ["Where", [one.project, one.environment].filter(Boolean).join(", ")],
              ["When", moment(one.at)],
              one.result === "done" && !!one.reason && ["Why", one.reason],
              !!one.ip && ["From", one.ip],
              !!one.userAgent && ["With", <span key="with" title={one.userAgent}>{browserOf(one.userAgent)}</span>],
            ]} />
            {one.changes.map(({ field, before, after }) => <div key={field} className={css.change}><code><Read>{field}</Read></code><Code lang="ts" diff>{[before !== null && `- ${before}`, after !== null && `+ ${after}`].filter(Boolean).join("\n")}</Code></div>)}
            {times.length > 1 && <Some title={`${times.length} times`} lines={times} here={id} onSelect={onSelect} />}
            {one.actor && <SameDay line={one} but={times} actor={one.actor} onSelect={onSelect} />}
          </>
        )}
      </Answer>
    </ReadDialog>
  );
}

/** What else they did that day, which is what someone reading a line asks next. */
function SameDay({ line, but, actor, onSelect }: { line: AuditLine; but: readonly AuditLine[]; actor: string; onSelect: (id: number) => void }) {
  const from = midnight(line.at);
  const { data } = useFn(auditListFn, { actor, from, to: from + DAY - 1, limit: 12 }, { refetchInterval: false });
  const others = data?.rows.filter(({ id }) => id !== line.id && !but.some((one) => one.id === id)) ?? [];
  if (!others.length) return null;
  const day = dayOf(line.at);
  return <Some title={`Same ${CALLED[line.by]} ${day === "Today" || day === "Yesterday" ? day.toLowerCase() : `on ${day}`}`} lines={others} onSelect={onSelect} />;
}

/** Other lines, each a press away. */
function Some({ title, lines, here, onSelect }: { title: string; lines: readonly AuditLine[]; /** The one that is open. */ here?: number; onSelect: (id: number) => void }) {
  return (
    <div className={css.shown}>
      <span>{title}</span>
      <ul className={css.people}>{lines.map(({ id, at, did, to }) => <li key={id}><button type="button" className={css.did} aria-current={id === here || undefined} onClick={() => onSelect(id)}><time>{hour(at)}</time><span>{did}</span><small>{id === here ? "This one" : to}</small></button></li>)}</ul>
    </div>
  );
}
