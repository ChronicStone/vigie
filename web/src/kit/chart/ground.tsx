import { Fragment } from "react";

/** Which dots of a square of four by four go out first, so that a thinner ground stays an even one. */
const ORDER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
const [PITCH, ROWS] = [5, 160];
/** Thin at the foot, whole from 125 px up. */
const DOTS = Array.from({ length: ROWS }, (_, row) => ORDER[row % 4]!.map((nth, column) => (nth / 16 < 0.3 + row * 0.028 ? `M${column * PITCH + 1} ${(ROWS - row) * PITCH - 4}h3v3h-3z` : "")).join("")).join("");
const [WIDE, TALL] = [ORDER.length * PITCH, ROWS * PITCH];

/** Under the one line that is read, step by step: dense against it, then thinner, and gone. The dots of one step stand where those of the next do. */
const DENSITY = [["M0 0h2v2H0z", 4, 24], ["M0 0h2v2H0zM4 4h2v2H4z", 8, 16], ["M0 0h2v2H0z", 8, 16]] as const;
const dotted = (at: number) => Math.ceil(at / 4) * 4;
export function Fringe({ id, steps, wide, left, right, base }: { id: string; /** Where each one begins, and how high it is. */ steps: readonly (readonly [x: number, y: number])[]; wide: number; left: number; right: number; base: number }) {
  let under = 0;
  // Clear of its two sides, when there is room to be.
  const aside = wide > 20 ? 4 : 0;
  return DENSITY.map(([dots, pitch, tall], i) => {
    const from = under;
    under += tall;
    return (
      <Fragment key={i}>
        <pattern id={`${id}${i}`} patternUnits="userSpaceOnUse" width={pitch} height={pitch}><path fill="var(--dots)" d={dots} /></pattern>
        <path fill={`url(#${id}${i})`} opacity={0.7} d={steps.map(([x, y]) => {
          const [start, end, top] = [dotted(Math.max(left, x) + aside), Math.min(right, x + wide) - aside, dotted(y + 4) + from];
          const high = Math.min(tall, base - top);
          return end > start && high > 0 ? `M${start} ${top}H${Math.floor(end)}v${high}H${start}z` : "";
        }).join("")} />
      </Fragment>
    );
  });
}

/** What stands under a curve and in the bar of a run: one tile, the same for all, hung from the baseline. The curve moves over it, the dots stay where they are. In --soft and --dots of what it is in. */
export const Ground = ({ id, left = 0, base }: { id: string; left?: number; base: number }) => <pattern id={id} patternUnits="userSpaceOnUse" x={left} y={base - TALL} width={WIDE} height={TALL}><path fill="var(--soft)" d={`M0 0h${WIDE}v${TALL}h-${WIDE}z`} /><path fill="var(--dots)" d={DOTS} /></pattern>;
