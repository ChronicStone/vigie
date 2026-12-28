import { useSyncExternalStore } from "react";

export const NARROW = "(max-width: 600px)";
export const TOUCH = `(pointer: coarse), ${NARROW}`;

const watch = (media: string) => (changed: () => void) => {
  const query = matchMedia(media);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
export const watchTouch = watch(TOUCH);
const watchNarrow = watch(NARROW);

/** On a phone. */
export const useNarrow = () => useSyncExternalStore(watchNarrow, () => matchMedia(NARROW).matches, () => false);

const watchSlim = watch("(max-width: 900px)");
/** No room for a rail beside the page: a <Split> is one column here, and what it shows of a row comes up from the bottom. */
export const useSlim = () => useSyncExternalStore(watchSlim, () => matchMedia("(max-width: 900px)").matches, () => false);

const COVERED = "(max-width: 1099px)";
const watchCovered = watch(COVERED);
/** What is read of a row covers the page: beside it, a list would have no room for its words. */
export const useOverPage = () => useSyncExternalStore(watchCovered, () => matchMedia(COVERED).matches, () => false);

const WIDE = "(min-width: 1240px)";
const watchWide = watch(WIDE);
/** Room for a full list beside its rail. */
export const useWide = () => useSyncExternalStore(watchWide, () => matchMedia(WIDE).matches, () => true);
