import css from "./group.module.css";
import { Icon } from "./icon.tsx";
import type { Tone } from "./tag.tsx";

/** What the head of a group says beside its name. Left out, it is its name and how many are in it. */
export interface GroupHead {
  /** A square before the name. Left out: a day, a folder, no square. */
  tone?: Tone;
  /** When the rows are only the first of many: how many there are in all. */
  count?: number;
  /** One short fact at the end: "worst 41 min". */
  note?: string;
  /** Folded until it is opened. */
  isFolded?: boolean;
}

/** The head of a group, in a Table or over a Lines: all of it is pressed, and what is under it folds. */
export function GroupBand({ name, count, tone, note, isOpen, onPress }: Omit<GroupHead, "isFolded"> & { name: string; isOpen: boolean; onPress: () => void }) {
  return <button type="button" className={css.head} data-tone={tone} aria-expanded={isOpen} onClick={onPress}><b>{name}</b>{count !== undefined && <span>{count.toLocaleString("en-GB")}</span>}{note && <small>{note}</small>}<Icon name="chevron" size={12} /></button>;
}
