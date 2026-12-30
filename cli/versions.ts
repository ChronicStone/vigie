/** Which of two versions is the newer one, by the rules of npm. What comes after a "-" is not out yet, so it is before. */
export function inOrder(a: string, b: string): number {
  const [one, other] = [a, b].map((version) => {
    const [numbers = "", ...before] = version.split("+")[0]!.split("-");
    return { numbers: numbers.split(".").map(Number), before: before.join("-") };
  }) as [{ numbers: number[]; before: string }, { numbers: number[]; before: string }];
  for (const at of [0, 1, 2]) if ((one.numbers[at] ?? 0) !== (other.numbers[at] ?? 0)) return Math.sign((one.numbers[at] ?? 0) - (other.numbers[at] ?? 0));
  if (!one.before || !other.before) return one.before === other.before ? 0 : one.before ? -1 : 1;
  return Math.sign(one.before.localeCompare(other.before, "en", { numeric: true }));
}
