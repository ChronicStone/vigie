/** Which dots of a square of four by four go out first, so that a thinner ground stays an even one. */
const ORDER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
const [PITCH, ROWS] = [5, 160];
/** Thin at the foot, whole from 125 px up. */
const DOTS = Array.from({ length: ROWS }, (_, row) => ORDER[row % 4]!.map((nth, column) => (nth / 16 < 0.3 + row * 0.028 ? `M${column * PITCH + 1} ${(ROWS - row) * PITCH - 4}h3v3h-3z` : "")).join("")).join("");
const [WIDE, TALL] = [ORDER.length * PITCH, ROWS * PITCH];

/** What stands under a curve and in the bar of a run: one tile, the same for all, hung from the baseline. The curve moves over it, the dots stay where they are. In --soft and --dots of what it is in. */
export const Ground = ({ id, left = 0, base }: { id: string; left?: number; base: number }) => <pattern id={id} patternUnits="userSpaceOnUse" x={left} y={base - TALL} width={WIDE} height={TALL}><path fill="var(--soft)" d={`M0 0h${WIDE}v${TALL}h-${WIDE}z`} /><path fill="var(--dots)" d={DOTS} /></pattern>;
