const HOUR = 3_600_000;
const TOM = "Tom Vidal", INES = "Inès Roche", SALOME = "Salomé Kern";

/** What the shop put out in four weeks. `ago` in hours. A page and a machine send what they do under the one of that hour. */
export const RELEASES: readonly [version: string, ago: number, title: string, by: string][] = [
  ["1ed5c2dc", 53 / 60, "Price lists, and the tax from Taxbox", TOM],
  ["287f5d61", 9, "Retry webhooks, smaller pictures", INES],
  ["f60fa664", 18, "Rank search by stock", SALOME],
  ["5b8e5172", 26.4, "Returns from the account page", INES],
  ["c2d81077", 52, "Fix the cart badge", TOM],
  ["77ae02f4", 77, "Round order totals", SALOME],
  ["70ac5d19", 144, "Update the worker image", TOM],
  ["5b9f3180", 193, "Gift cards", INES],
  ["19de40ab", 267, "Faster product pictures", SALOME],
  ["a81c77d2", 459, "Search in two languages", SALOME],
  ["3f0b96e1", 531, "Parcels leave from the closest shop", TOM],
];

/** The same inside ClickHouse, for the rows that are made there. `at`: a column. */
export const releaseSql = (at: string, now: number) => `multiIf(${RELEASES.slice(0, -1).map(([version, ago]) => `${at} >= toDateTime(${Math.ceil((now - ago * HOUR) / 1000)}), '${version}'`).join(", ")}, '${RELEASES.at(-1)![0]}')`;

/** The one that was out at a moment, and when it went out. `now`: when the demo was filled. */
export function releaseAt(at: number, now: number) {
  const [version, ago] = RELEASES.find(([, ago]) => now - at <= ago * HOUR) ?? RELEASES.at(-1)!;
  return { version, since: now - ago * HOUR };
}
