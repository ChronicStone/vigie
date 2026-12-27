/** "12%", "4 min", "0% of its budget": a percentage touches its figure, a unit does not. */
export const inUnit = (value: number | string, unit?: string) => (unit ? `${value}${unit.startsWith("%") ? "" : " "}${unit}` : String(value));
