import type { AskJson, OtherJson } from "../../sdk/json/index.ts";

/** A metric from two others, A / B or A - B: one question that holds both. Read by the server and by the browser. */
export type Two = Pick<AskJson, "dividedBy" | "percent" | "minus">;
type Half = Pick<AskJson, "from" | "where" | "measure">;

export const otherOf = ({ dividedBy, minus }: Two): OtherJson | undefined => dividedBy ?? minus;
/** The two halves, or the only one. */
export const halvesOf = <A extends Half & Two>(ask: A): readonly [Half, ...Half[]] => { const other = otherOf(ask); return other ? [ask, other] : [ask]; };
/** What makes it of two, and nothing else of the question. */
export const twoOf = ({ dividedBy, percent, minus }: Two): Two => ({ ...(dividedBy && { dividedBy }), ...(percent && { percent }), ...(minus && { minus }) });
/** The same question with its second half changed. */
export const withOther = <A extends Two>(ask: A, change: (other: OtherJson) => OtherJson): A => ({ ...ask, ...(ask.dividedBy && { dividedBy: change(ask.dividedBy) }), ...(ask.minus && { minus: change(ask.minus) }) });

const and = <H extends Half>(half: H, more: NonNullable<Half["where"]>): H => (more.length ? { ...half, where: [...(half.where ?? []), ...more] } : half);
/** Only some of them: what narrows a metric of two narrows both, or a part would be divided by the whole. */
export const narrowed = <A extends Half & Two>(ask: A, more: NonNullable<Half["where"]>): A => withOther(and(ask, more), (other) => and(other, more));
