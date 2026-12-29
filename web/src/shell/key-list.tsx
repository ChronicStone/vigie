import { Dialog, Kbd } from "../kit/index.ts";
import css from "./key-list.module.css";
import { JUMPS } from "./places.ts";

/** Keys that work on every page. The list on "?" is drawn from this and from the places, so it cannot lie. */
const EVERYWHERE = [["mod+K", "Find anything"], ["/", "Find on this page"], ["j", "Next row"], ["k", "Previous row"], ["Enter", "Open the row"], ["?", "This list"]] as const;
/** In the hands of who edits a dashboard. The first arrow takes the first chart. */
const ON_BOARD = [["Arrows", "Go to a chart"], ["shift+Arrows", "Take one more"], ["alt+Arrows", "Move it"], ["alt+shift+Arrows", "Resize it"], ["Backspace", "Remove it"], ["mod+D", "Copy it"], ["mod+Z", "Undo"]] as const;

export default function KeyList({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} kind="settings" title="Keyboard">
      <div className={css.keys}>
        <dl>{[...(open && document.querySelector("[data-board]") ? ON_BOARD : []), ...EVERYWHERE].map(([keys, what]) => <div key={keys}><dt>{what}</dt><dd><Kbd keys={keys} /></dd></div>)}</dl>
        <dl>{[...JUMPS].map(([key, { label }]) => <div key={key}><dt>{label}</dt><dd><Kbd keys="G" /> <Kbd keys={key.toUpperCase()} /></dd></div>)}</dl>
      </div>
    </Dialog>
  );
}
