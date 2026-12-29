import { useSyncExternalStore } from "react";

const NARROW = "(max-width: 600px)";
const TOUCH = `(pointer: coarse), ${NARROW}`;

const watch = (media: string) => (changed: () => void) => {
  const query = matchMedia(media);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
export const watchTouch = watch(TOUCH);
const watchNarrow = watch(NARROW);

/** On a phone. */
export const useNarrow = () => useSyncExternalStore(watchNarrow, () => matchMedia(NARROW).matches, () => false);

const COVERED = "(max-width: 1099px)";
const watchCovered = watch(COVERED);
/** What is read of a row covers the page: beside it, a list would have no room for its words. */
export const useOverPage = () => useSyncExternalStore(watchCovered, () => matchMedia(COVERED).matches, () => false);

/** The window, less what a panel used beside every page takes of it. `@container window` says the same to a stylesheet. */
let room: number | undefined;
const told = new Set<() => void>();
const watchRoom = (changed: () => void) => { told.add(changed); return () => { told.delete(changed); }; };
const roomNow = () => room ?? innerWidth;
/** For the root of the kit: the room of the pages is what is left in it. */
export function keepRoom(root: HTMLElement) {
  const seen = new ResizeObserver(([entry]) => { room = entry!.contentRect.width; for (const changed of told) changed(); });
  seen.observe(root);
  return () => { seen.disconnect(); room = undefined; };
}

/** A panel stands beside the pages, and is used with them. */
export const useBeside = () => useSyncExternalStore(watchRoom, () => innerWidth - roomNow() > 100, () => false);
/** No room for a rail beside the page: a <Split> is one column here, and what it shows of a row comes up from the bottom. */
export const useSlim = () => useSyncExternalStore(watchRoom, () => roomNow() <= 900, () => false);
/** Two lists beside each other have no room for their words. */
export const useTight = () => useSyncExternalStore(watchRoom, () => roomNow() < 1100, () => false);
/** Room for a full list beside its rail. */
export const useWide = (from = 1240) => useSyncExternalStore(watchRoom, () => roomNow() >= from, () => true);
