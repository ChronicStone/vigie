import { FOUND } from "./kept.ts";
import type { Kind } from "../kit/index.ts";
import { EVERY, SECTIONS, SETTINGS } from "./places.ts";

export interface Hit {
  group: string;
  label: string;
  kind: Kind;
  /** Its name comes from code: a route, a queue. A page, a person and an alert have a name that people wrote. */
  isCode?: boolean;
  to: string;
  search?: Record<string, unknown>;
  /** Said on the right, in grey: where it is, how it goes. */
  aside?: string;
  /** It is wrong now: its icon is red. */
  bad?: boolean;
}
export interface Found { hit: Hit; score: number; at: readonly [number, number][] }

/** Everything that can be reached without asking the server. */
export const PAGES: readonly Hit[] = [
  ...EVERY.map((place): Hit => ({ group: "Pages", label: place.label, kind: place.kind, to: place.to })),
  ...EVERY.flatMap((place) => (place.views ?? []).filter((view) => view.label !== "List").map((view): Hit => ({ group: "Pages", label: view.label, kind: place.kind, to: view.to, aside: place.label }))),
  { group: "Pages", label: "Settings", kind: SETTINGS.kind, to: SETTINGS.to },
  { group: "Pages", label: "Commands", kind: "queue", to: "/jobs/runs", search: { only: "commands" }, aside: "Jobs" },
  { group: "Pages", label: "New alert", kind: "bell", to: "/alerts/new", aside: "Alerts" },
  ...SECTIONS.map((section): Hit => ({ group: "Pages", label: section.label, kind: SETTINGS.kind, to: section.to, aside: "Settings" })),
];
/** Before anything is typed: the places alone. */
export const START = PAGES.filter((hit) => !hit.aside);

/** An id, bare or inside a link that was pasted. */
export function pastedId(text: string): string {
  const inLink = /(?:traces|requests|runs?)\/([\w-]{8,})/i.exec(text)?.[1];
  const value = (inLink ?? text).trim();
  return /^[0-9a-f]{16,32}$/i.test(value) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(value) ? value : "";
}

/** What the server found for these words. Until it comes, its answer to the words before says nothing sure: only what holds these too is still in the list, and nothing at all for a pasted id. */
export function answerTo<T>(words: string, asked: string, { data = [], isPlaceholderData: isLast }: { data?: readonly T[]; isPlaceholderData: boolean }): { found: readonly T[]; isSure: boolean } {
  const isSure = asked === words && !isLast;
  return { found: isSure || !pastedId(words) ? data : [], isSure };
}

/** Each word must be there. The start of the name counts most, then the start of a word, then anywhere. Null when a word is missing. */
export function match(label: string, words: string): Omit<Found, "hit"> | null {
  const low = label.toLowerCase();
  let score = 0;
  const at: [number, number][] = [];
  for (const word of words.toLowerCase().split(/\s+/).filter(Boolean)) {
    const start = low.indexOf(word);
    if (start < 0) return null;
    // A later start of a word beats an earlier middle: "map" is Service map, not Bitmaps.
    const edge = start === 0 ? 0 : low.search(new RegExp(`[\\s/.:_-]${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)) + 1;
    const best = edge > 0 ? edge : start;
    // 7781 is order_7781 before it is PC-77812.
    score += (best === 0 ? 0 : edge > 0 ? 1 : 3) + (/^[a-z\d]/.test(low.slice(best + word.length)) ? 0.5 : 0);
    at.push([best, best + word.length]);
  }
  return { score: score + label.length / 1000, at: at.toSorted((a, b) => a[0] - b[0]) };
}

const PER_GROUP = 6;
/** What was found, best first inside each group, and the group of the best one first. */
export function rank(hits: readonly Hit[], words: string, sure: (hit: Hit) => boolean = () => false): Found[] {
  const found = hits.flatMap((hit): Found[] => {
    const fit = match(hit.label, words);
    return fit ? [{ hit, ...fit }] : sure(hit) ? [{ hit, score: -1, at: [] }] : [];
  });
  const groups = new Map<string, Found[]>();
  for (const one of found.toSorted((a, b) => a.score - b.score)) {
    const group = groups.get(one.hit.group) ?? [];
    if (group.length < PER_GROUP) group.push(one);
    groups.set(one.hit.group, group);
  }
  return [...groups.values()].flat();
}

const KEY = FOUND;
export function recents(): Hit[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Hit[];
    return kept.map(({ bad: _, ...hit }) => ({ ...hit, group: "Recent" }));
  } catch {
    return [];
  }
}
export function keep(hit: Hit) {
  try {
    localStorage.setItem(KEY, JSON.stringify([hit, ...recents().filter((other) => other.to !== hit.to || other.label !== hit.label)].slice(0, 5)));
  } catch {}
}
