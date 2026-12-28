import { count, length, size } from "@web/lib/say.ts";
import type { Subject } from "@web/lib/subject.ts";

/** 1.4 ms and 38.7 s: under ten, the digit after the point is half of the answer. */
export const ran = (ms: number) => (ms >= 1 && ms < 9.95 ? `${count(ms)} ms` : length(ms));
/** "37 MB", "8 KB": a size on disk needs no tenth over ten. */
export const onDisk = (bytes: number) => size(bytes).replace(/^(\d{2,})\.\d/, "$1");

/** A share never goes over the whole. The scale stops there once it comes near, and stays close to the curve before. */
export const wholeOf = (shares: readonly (number | null)[]) => (shares.some((share) => share !== null && share > 0.4) ? 1 : undefined);

export const tableOf = (name: string) => ({ is: "table", name }) satisfies Subject;
/** Who asked for it: a job, or a route by its method and its path. */
export function askerOf({ entry, job }: { entry: string; job: boolean }): Subject {
  if (job) return { is: "job", name: entry };
  const [method = "", ...route] = entry.split(" ");
  return { is: "route", method, route: route.join(" ") };
}
