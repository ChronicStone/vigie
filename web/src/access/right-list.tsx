import { Checkbox } from "../kit/index.ts";
import css from "./connect.module.css";
import { needsOf, PERMISSIONS, type Permission } from "./rights.ts";

/** One right counts only with those it needs: ticking it ticks them, and taking one away takes what relied on it. */
export function turned(held: readonly Permission[], right: Permission, on: boolean): Permission[] {
  if (on) return [...new Set([...held, ...needsOf(right), right])];
  return held.filter((other) => other !== right && !needsOf(other).includes(right));
}

/** Rights as sentences, each with its box. */
export function RightList({ rights, held, fixed = [], asked = [], onChange }: { rights: readonly Permission[]; held: readonly Permission[]; /** Always on. */ fixed?: readonly Permission[]; /** What the program asked for itself. */ asked?: readonly Permission[]; onChange: (held: Permission[]) => void }) {
  return rights.map((right) => (
    <div key={right} className={css.right} data-on={held.includes(right) || undefined} data-fixed={fixed.includes(right) || undefined}>
      <Checkbox on={held.includes(right)} disabled={fixed.includes(right)} onChange={(on) => onChange(turned(held, right, on))}>{PERMISSIONS[right].says}</Checkbox>
      {fixed.includes(right) ? <small>always</small> : asked.includes(right) && <small>asked for</small>}
    </div>
  ));
}
