// From Loglane (MIT), see THIRD_PARTY_NOTICES.md. A name in a line leaves one shape for each person: "User ada logged
// in", "User bob logged in". Shapes of the same length whose words mostly agree become one, with <any> where they
// differ, in the way the Drain log parser groups lines.

export const ANY = "<any>";
/** The share of the words that must be the same. */
const ALIKE = 0.6;
/** Under this many shapes the word that changes is one people know, such as the name of a job, and each stays. */
const FROM = 12;

const isPlace = (word: string) => /^<\w+>[.,;:]?$/.test(word);
type Shape = { level: string; pattern: string; lines: number };
type Cluster<Row> = { words: string[]; rows: Row[] };

function alike(pattern: readonly string[], words: readonly string[]) {
  let same = 0;
  let told = 0;
  for (let i = 0; i < words.length; i++) {
    if (pattern[i] !== words[i] && pattern[i] !== ANY) continue;
    same++;
    if (pattern[i] === words[i] && !isPlace(words[i]!)) told++;
  }
  return told > 0 && same / words.length >= ALIKE;
}

/** Rows whose shapes are one, the most frequent first. `join` makes one row of them. */
export function mergeShapes<Row extends Shape>(rows: readonly Row[], join: (rows: readonly Row[], pattern: string) => Row): Row[] {
  const groups = new Map<string, Cluster<Row>[]>();
  const clusters: Cluster<Row>[] = [];
  for (const row of rows.toSorted((a, b) => b.lines - a.lines)) {
    const words = row.pattern.split(" ");
    // The first word of a line is rarely a value, and it keeps the groups that are compared small.
    const key = `${row.level} ${words.length} ${words[0]}`;
    const near = groups.get(key) ?? [];
    const found = near.find((cluster) => alike(cluster.words, words));
    if (found) {
      found.words = found.words.map((word, i) => (word === words[i] ? word : ANY));
      found.rows.push(row);
      continue;
    }
    const cluster = { words, rows: [row] };
    near.push(cluster);
    groups.set(key, near);
    clusters.push(cluster);
  }
  return clusters.flatMap(({ words, rows: same }) => (same.length >= FROM ? [join(same, words.join(" "))] : same)).toSorted((a, b) => b.lines - a.lines);
}

/** Finds the shapes behind one with <any> in it, written the same for JavaScript and for ClickHouse. */
export const shapesBehind = (pattern: string) => `^${pattern.split(ANY).map((part) => part.replace(/[\\.+*?()|[\]{}^$]/g, "\\$&")).join("[^ ]+")}$`;
