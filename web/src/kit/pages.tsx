import { count } from "../lib/say.ts";
import { Hole } from "./arrive.tsx";
import { IconButton } from "./button.tsx";
import css from "./pages.module.css";

/** The room of `Pages` until the list is there. */
export const PagesToCome = () => <div className={css.pages}><Hole w={96} /></div>;

/** Where one is in a list that comes page by page, and the way on: `<Block footer={<Pages from={0} shown={50} of={601} />} ruled>`. Without `onGo` it only says so. */
export function Pages({ from, shown, of, onGo }: { /** So many are before these. */ from: number; shown: number; of: number; /** 1 to the next ones, -1 back. */ onGo?: (by: 1 | -1) => void }) {
  return (
    <nav className={css.pages} aria-label="Pages">
      <span>{onGo ? `${count(from + 1)}–${count(from + shown)} of ${count(of)}` : `Latest ${count(shown)} of ${count(of)}`}</span>
      {onGo && <><span data-way="back"><IconButton label="Before" icon="chevron" disabled={from === 0} onClick={() => onGo(-1)} /></span><span data-way="on"><IconButton label="Next" icon="chevron" disabled={from + shown >= of} onClick={() => onGo(1)} /></span></>}
    </nav>
  );
}
