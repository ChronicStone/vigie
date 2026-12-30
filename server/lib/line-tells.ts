import { type Drawn } from "../definitions/looks.ts";

/** What a column of the list says already, or what only a machine reads. */
const SAID = /^(operation|action|outcome|status|method|path|route|requestId|durationMs|logger|workerId|userAgent|http|url|network|db|cache|error|why|fix|link|vigie|taskOutcome|trace|span|session|hydration|load|vitals)(\.|$)|^task\.(id|run|kind|integration|waitMs|retryAt)$|^page\.(visit|view|began|clicks|stayedMs|how|rendered|language)$/;
const [MOST, LONGEST] = [4, 40];

/** `order.id` is an order, `workspace.accountId` an account. */
const nameOf = (field: string) => { const parts = field.split("."); const last = parts.at(-1)!; return /^(id|key)$/.test(last) && parts.length > 1 ? parts.at(-2)! : last.replace(/(?<=[a-z])Id$/, ""); };
/** Why it failed, then who and what it was about, then the rest. */
const rankOf = (field: string) => (field === "reason" ? 0 : field === "task.key" || /(\.id|Id)$/.test(field) ? 1 : 2);

/** `bad`: the app says that this value is bad news. */
export type Tell = readonly [name: string, value: string, bad?: true | undefined];
const NONE: Pick<Drawn, "columns" | "used"> = { columns: [], used: new Set() };

/** The few fields that follow the words of a line, `order=order_7816 account=cus_7`: enough to see what goes on without opening it. What the app chose to say comes first. */
export function tellsOf(attrs: Record<string, string>, body: string, { columns, used }: Pick<Drawn, "columns" | "used"> = NONE): Tell[] {
  const told = new Map<string, string>();
  const first = columns.map(({ label, says, bad }): Tell => [label.charAt(0).toLowerCase() + label.slice(1), says, bad]);
  if (first.length >= MOST) return first;
  const names = new Set(first.map(([name]) => name));
  for (const field of Object.keys(attrs).filter((one) => !SAID.test(one) && !used.has(one) && !(one.endsWith(".currency") && used.has(one.replace(/currency$/, "amount")))).toSorted((a, b) => rankOf(a) - rankOf(b))) {
    const [, kind, of] = (field === "task.key" && /^([a-z]+):(.+)$/i.exec(attrs[field]!)) || [];
    const [name, value] = kind ? [kind, of!] : [nameOf(field), attrs[field]!];
    if (told.has(name) || names.has(name) || value.trim() === "" || value === "0" || value.length > LONGEST || /^[[{]/.test(value) || body.includes(value)) continue;
    told.set(name, value);
    if (told.size + first.length === MOST) break;
  }
  return [...first, ...told];
}
