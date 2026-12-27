/**
 * The country a clock is set to: "Europe/Zurich" is CH. An address would say it too, with a file of 60 MB that is old within
 * a month, and an address is what Vigie does not keep. The zone itself is dropped once it said this.
 */
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Zones were renamed, and each browser says the old name or the new one. These are the ones that Bun does not know. */
const RENAMED = {
  "Africa/Asmara": "ER", "America/Atikokan": "CA", "America/Indiana/Indianapolis": "US", "America/Kentucky/Louisville": "US", "America/Montreal": "CA", "America/Nipigon": "CA", "America/Nuuk": "GL",
  "America/Pangnirtung": "CA", "America/Rainy_River": "CA", "America/Thunder_Bay": "CA", "America/Yellowknife": "CA", "Asia/Choibalsan": "MN", "Asia/Chongqing": "CN", "Asia/Harbin": "CN", "Asia/Ho_Chi_Minh": "VN",
  "Asia/Istanbul": "TR", "Asia/Kashgar": "CN", "Asia/Kathmandu": "NP", "Asia/Kolkata": "IN", "Asia/Macao": "MO", "Asia/Tel_Aviv": "IL", "Asia/Ulan_Bator": "MN", "Asia/Yangon": "MM", "Atlantic/Faroe": "FO",
  "Atlantic/Jan_Mayen": "SJ", "Europe/Belfast": "GB", "Europe/Kyiv": "UA", "Europe/Nicosia": "CY", "Europe/Tiraspol": "MD", "Europe/Uzhgorod": "UA", "Europe/Zaporozhye": "UA", "Pacific/Chuuk": "FM",
  "Pacific/Kanton": "KI", "Pacific/Pohnpei": "FM",
};
const WITHIN: readonly (readonly [string, string])[] = [["America/Argentina/", "AR"], ["Australia/", "AU"], ["Brazil/", "BR"], ["Canada/", "CA"], ["Chile/", "CL"], ["Mexico/", "MX"], ["US/", "US"]];

let known: Map<string, string> | undefined;
function zones() {
  if (known) return known;
  known = new Map(Object.entries(RENAMED));
  const names = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
  for (const first of LETTERS) for (const second of LETTERS) {
    const code = first + second;
    if (!names.of(code)) continue;
    for (const zone of (new Intl.Locale(`und-${code}`) as { getTimeZones?: () => string[] | undefined }).getTimeZones?.() ?? []) known.set(zone, code);
  }
  return known;
}
/** Nothing for a clock that is set to no place, such as UTC. */
export const countryOf = (zone: unknown): string | undefined => (typeof zone === "string" && zone.includes("/") ? (zones().get(zone) ?? WITHIN.find(([start]) => zone.startsWith(start))?.[1]) : undefined);
