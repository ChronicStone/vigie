import { Hidden } from "./kit.tsx";
import css from "./life-cells.module.css";

/** Squares in a line, as one drawing: those of `many` that are. */
const cells = (many: number, [wide, tall]: readonly [number, number], is: (nth: number) => boolean) => Array.from({ length: many }, (_, i) => (is(i) ? `M${i * (wide + 2)} 0h${wide}v${tall}h-${wide}z` : "")).join("");

/** How much of a life is spent, in cells. Its words stand beside it: "78 days left". `spent`: from 0 to 1. */
export function LifeCells({ spent, tone, of = 24 }: { spent: number; /** first: the one that ends before the others. */ tone?: "soon" | "wrong" | "first"; /** How many cells. */ of?: number }) {
  const lit = Math.min(of, Math.max(1, Math.round(spent * of)));
  return <svg className={css.life} data-tone={tone} width={of * 7 - 2} height={8} viewBox={`0 0 ${of * 7 - 2} 8`} aria-hidden="true"><path d={cells(of, [5, 8], (i) => i >= lit)} data-off="" /><path d={cells(of, [5, 8], (i) => i < lit)} /></svg>;
}

/** What a role may do: a line for each family of rights, a cell for each right. */
export function RightCells({ families, small }: { families: readonly { name: string; has: readonly boolean[] }[]; /** In a third or a quarter of the page. */ small?: boolean }) {
  const size = [small ? 15 : 20, 10] as const;
  const most = Math.max(...families.map(({ has }) => has.length));
  return (
    <dl className={css.rights} data-small={small || undefined}>
      {families.map(({ name, has }) => {
        const held = has.filter(Boolean).length;
        return <div key={name} data-none={held === 0 || undefined}><dt>{name}</dt><dd title={`${held} of ${has.length}`}><Hidden>{`${held} of ${has.length}`}</Hidden><svg width={most * (size[0] + 2) - 2} height={10} aria-hidden="true"><path d={cells(has.length, size, (i) => !has[i])} data-off="" /><path d={cells(has.length, size, (i) => has[i]!)} /></svg></dd></div>;
      })}
    </dl>
  );
}
