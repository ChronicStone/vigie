/** What each machine of the demo reads: busy with the hour, never smooth, started again by every release. */
const MINUTE = 60_000;

/** From 0 to 1, always the same for the same words. */
export function dice(...words: (string | number)[]) {
  let hash = 2166136261;
  for (const letter of words.join(" ")) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
}
/** Wanders between 0 and 1, and turns about once per `every`. */
export function wander(name: string, t: number, every: number) {
  const step = Math.floor(t / every);
  const into = t / every - step;
  const from = dice(name, step);
  return from + (dice(name, step + 1) - from) * into * into * (3 - 2 * into);
}

/** `started`: when the version it runs went live. `load`: 1 on an ordinary minute. */
export function machineAt(name: string, t: number, started: number, load: number) {
  const up = Math.max(0, t - started) / MINUTE;
  const minute = Math.floor(t / MINUTE);
  const burst = dice(name, "burst", minute) > 0.965 ? 14 + dice(name, "how much", minute) * 26 : 0;
  const warming = up < 4 ? 22 - up * 5 : 0;
  const cpu = Math.max(1.5, load * (5 + 7 * wander(`${name} hour`, t, 47 * MINUTE) + 5 * wander(`${name} minutes`, t, 6 * MINUTE)) + dice(name, "cpu", minute) * 3 + burst + warming);
  // The heap fills until it is collected, and keeps a little more each time.
  const cycle = 9 + Math.floor(dice(name, "cycle") * 5);
  const kept = 96 + Math.min(70, up * 0.11) + 10 * wander(`${name} kept`, t, 80 * MINUTE);
  const heap = kept + ((minute % cycle) / cycle) * 34 * load + dice(name, "heap", minute) * 5;
  const memory = 148 + Math.min(1, up / 12) * 46 + kept * 0.9 + Math.floor(wander(`${name} pages`, t, 35 * MINUTE) * 5) * 6;
  const delay = 2.4 + cpu * 0.16 + dice(name, "delay", minute) * 1.6 + (burst ? burst * 0.6 : 0);
  const used = Math.min(18, Math.round(load * 2 + wander(`${name} pool`, t, 3 * MINUTE) * 5 + (burst ? 4 : 0)));
  return { cpu, memory, heap, delay, used, idle: Math.max(2, 14 - used - Math.floor(dice(name, "idle", Math.floor(minute / 20)) * 3)) };
}
