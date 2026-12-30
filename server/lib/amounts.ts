/** How a figure, a length, a share and an amount are written, on a page and in an answer to an agent. The page has the rest in `web/src/lib/say.ts`. */

const [whole, tenth, short] = [0, 1, 1].map((maximumFractionDigits, i) => new Intl.NumberFormat("en", { maximumFractionDigits, ...(i === 2 && { notation: "compact" }) })) as [Intl.NumberFormat, Intl.NumberFormat, Intl.NumberFormat];
/** So many digits after the point, and none that says nothing: 1.2, 12, never 12.0. */
export const cut = (value: number, digits: number) => String(Number(value.toFixed(digits)));
/** 1.20 and 1.24 stand one above the other in a column: only a round figure loses its digits. */
const even = (value: number, digits: number) => value.toFixed(digits).replace(/\.0+$/, "");

/** 12,345. `short` is for an axis or a tick, where there is no room: 12.3K. */
export const count = (n: number, how?: "short") => (how && Math.abs(n) >= 10_000 ? short : Math.abs(n) < 10 ? tenth : whole).format(n);

/** 0.4 ms, 940 ms, 1.24 s, 12.4 s, 1 min 15 s, 41 min, 27 h 47 min, 3 days. Two units at most, and the second only while it changes something. */
export function length(ms: number): string {
  const long = Math.max(0, ms);
  if (long < 1) return long === 0 ? "0 ms" : long < 0.1 ? "<0.1 ms" : `${cut(long, 1)} ms`;
  if (long < 999.5) return `${Math.round(long)} ms`;
  if (long < 59_950) return `${even(long / 1000, long < 9_995 ? 2 : 1)} s`;
  const seconds = Math.round(long / 1000);
  if (seconds < 600) return seconds % 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds / 60} min`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
  return `${Math.round(minutes / 1440)} days`;
}
/** A part of a whole, from 0 to 1: 0.4%, 4.8%, 59.6%. A few among many are never none, and nearly all is never all. `short`: 59%, where a tenth of a point changes nothing. */
export function share(part: number, how?: "short"): string {
  if (!(part > 0)) return "0%";
  if (part >= 1) return "100%";
  if (how && part >= 0.0995 && part <= 0.99) return `${Math.round(part * 100)}%`;
  if (part < 0.0001) return "<0.01%";
  if (part > 0.9999) return ">99.99%";
  // Towards 100 it goes down, not up: what failed must still be seen.
  return part > 0.99 ? `${Math.floor(part * 10_000 + 1e-6) / 100}%` : `${cut(part * 100, part < 0.01 ? 2 : 1)}%`;
}
/** 512 B, 1.4 KB, 105 KB, 2.2 GB. */
export function size(bytes: number): string {
  let left = bytes;
  for (const unit of ["B", "KB", "MB", "GB"]) {
    if (left < 1023.5) return `${unit === "B" || left >= 99.95 ? Math.round(left) : cut(left, 1)} ${unit}`;
    left /= 1024;
  }
  return `${cut(left, 1)} TB`;
}

const purse = new Map<string, Intl.NumberFormat>();
/** €18,420.50, $0.0042. `short`: €18.4K. */
export function money(value: number, currency = "USD", how?: "short"): string {
  const big = Math.abs(value);
  const small = big > 0 && big < 0.1;
  const key = `${currency} ${small} ${how && big >= 1000} ${how && Number.isInteger(value)}`;
  if (!purse.has(key)) purse.set(key, new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", ...(small ? { maximumSignificantDigits: 2 } : how && big >= 1000 ? { notation: "compact", maximumFractionDigits: 1 } : how && Number.isInteger(value) ? { maximumFractionDigits: 0 } : {}) }));
  return purse.get(key)!.format(value).replace(/k$/, "K");
}

/** Names a store or a metric gives its units, in the one it is counted in here. */
const IN: Record<string, (value: number, how?: "short") => string> = {
  "ns": (value) => length(value / 1e6), "us": (value) => length(value / 1000), "ms": (value) => length(value), "s": (value) => length(value * 1000), "min": (value) => length(value * 60_000), "h": (value) => length(value * 3_600_000),
  // One thing in percent of another, or the work of four processors, is no part of a whole: it can pass 100.
  "%": (value, how) => (value > 100 ? `${value < 1000 ? cut(value, 1) : count(value, how)}%` : share(value / 100)), "By": (value) => size(value), "B": (value) => size(value), "KB": (value) => size(value * 1024), "MB": (value) => size(value * 1_048_576), "GB": (value) => size(value * 1_073_741_824),
  "x": (value) => `${cut(value, Math.abs(value) < 10 ? 1 : 0)}x`,
};
/** Any number, in what it is counted in: `figure(75, "s")` is "1 min 15 s". Its digits stop where they say nothing. */
export function figure(value: number, unit = "", how?: "short"): string {
  if (Object.hasOwn(IN, unit)) return value < 0 ? `−${IN[unit]!(-value, how)}` : IN[unit]!(value, how);
  const big = Math.abs(value);
  const said = big >= 10_000 && how ? short.format(value) : big >= 1000 ? whole.format(value) : cut(value, big >= 10 ? 1 : 2);
  // A percentage touches its figure, whatever it is a part of.
  return unit && unit !== "1" ? `${said}${unit.startsWith("%") ? "" : " "}${unit}` : said;
}
