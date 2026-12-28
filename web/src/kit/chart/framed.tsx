import css from "./framed.module.css";

interface Drawn { x: (at: number) => number; left: number; right: number; base: number; plotTop: number }
/** The period that was asked, in a drawing of a longer one, where that one has it. It is never too thin to be seen. */
export function Framed({ layout: { x, left, right, base, plotTop }, of: [from, to] }: { layout: Drawn; of: readonly [number, number] }) {
  if (x(from) >= right || x(to) <= left) return null;
  const start = Math.round(Math.max(left, Math.min(x(from), right - 9)));
  return <path className={css.framed} data-framed="" d={`M${start + 0.5} ${base}V${Math.round(plotTop) + 0.5}H${right - 0.5}V${base}`} />;
}
