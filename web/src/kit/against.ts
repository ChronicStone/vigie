/** What a chart is held against. Apart from the question that asks it: a page that only draws has no use for its lists. */
export type Against = "day" | "week";
export const AGAINST: Record<Against, string> = { day: "Yesterday", week: "Last week" };
