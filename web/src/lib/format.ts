const pad = (n: number) => String(n).padStart(2, "0");
export const hms = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
export const hm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayMonth = (t: number) => {
  const d = new Date(t);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
export const fms = (m: number | null | undefined) => {
  const v = Number(m ?? 0);
  if (v >= 60_000) return `${(v / 60_000).toFixed(v >= 600_000 ? 0 : 1)} min`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 1 : 2)} s`;
  if (v > 0 && v < 1) return `${v.toFixed(1)} ms`;
  return `${Math.round(v)} ms`;
};
export const num = (n: number | null | undefined) => Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 1 });
export const bytes = (n: number | null | undefined) => {
  let v = Number(n ?? 0);
  for (const unit of ["B", "kB", "MB", "GB", "TB"]) {
    if (v < 1024) return `${v >= 100 || unit === "B" ? Math.round(v) : v.toFixed(1)} ${unit}`;
    v /= 1024;
  }
  return `${v.toFixed(1)} PB`;
};
/** How long something lasted or waited: 12 s, 41 min, 1 h 20 min, 3 days. */
export const span = (ms: number) => {
  if (ms < 59_500) return `${Math.max(0, Math.round(ms / 1000))} s`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  if (minutes >= 48 * 60) return `${Math.round(minutes / 1440)} days`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
};
