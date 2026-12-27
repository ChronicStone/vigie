const round = (value: number) => Math.round(value * 10) / 10;

/** So many points at most: where nobody reads each one, more of them is a hedge. */
export function thin(values: readonly (number | null)[], most: number): readonly (number | null)[] {
  const size = Math.ceil(values.length / most);
  if (size < 2) return values;
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => {
    const group = values.slice(i * size, (i + 1) * size).filter((value) => value !== null);
    return group.length ? group.reduce((sum, value) => sum + value, 0) / group.length : null;
  });
}

/** Each value holds until the next. A missing one is a hole: nothing is drawn, and nothing is shaded. `rest` is where it stands at zero: nothing happened there, so it is drawn as a rule and not in the colour. */
export function stepPath(values: readonly (number | null)[], width: number, height: number, top: number) {
  const wide = width / Math.max(1, values.length);
  const floor = height - 1;
  const heightOf = (value: number) => round(floor - Math.min(1, Math.max(0, value) / top) * (height - 3));
  let line = "";
  let rest = "";
  let area = "";
  let start = 0;
  values.forEach((value, i) => {
    if (value === null) return;
    const [from, to] = [round(i * wide), round((i + 1) * wide)];
    const before = values[i - 1] ?? null;
    const y = heightOf(value);
    const still = y === floor;
    const flat = before !== null && heightOf(before) === floor;
    if (still) {
      if (before !== null && !flat) line += `V${floor}`;
      rest += flat ? `H${to}` : `M${from} ${y}H${to}`;
    } else line += before === null ? `M${from} ${y}H${to}` : `${flat ? `M${from} ${floor}` : ""}V${y}H${to}`;
    if (before === null) start = from;
    area += before === null ? `M${from} ${height}V${y}H${to}` : `V${y}H${to}`;
    if ((values[i + 1] ?? null) === null) area += `V${height}H${start}Z`;
  });
  return { line, rest, area };
}
