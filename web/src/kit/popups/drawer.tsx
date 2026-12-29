import { Dialog } from "@base-ui/react/dialog";
import { useRef, type ReactNode } from "react";
import { IconButton } from "../button.tsx";
import { Hidden, useLayer } from "../kit.tsx";
import { useWayBack } from "../back.ts";
import { useBeside } from "../media.ts";
import css from "../sheet.module.css";

/** The rail of `Split` on a phone: it comes up from the bottom, over the list. With a panel beside the pages it covers the page alone, and what is typed in the panel goes on. */
export function Drawer({ label, open, onClose, closes, children }: { label: string; open: boolean; onClose: () => void; /** What it holds has its own Close. */ closes?: boolean; children: ReactNode }) {
  useWayBack(open);
  const layer = useLayer();
  const beside = useBeside();
  const sheet = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root open={open} modal={!beside} disablePointerDismissal={beside} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal container={layer}>
        <Dialog.Backdrop className={css.veil} />
        {/* The sheet itself has the focus: a finger sees no ring on Close, and the Tab key goes there first. */}
        <Dialog.Popup ref={sheet} initialFocus={beside ? false : sheet} className={css.drawer} data-keys-stay-here="">
          <Dialog.Title render={<Hidden>{label}</Hidden>} />
          {!closes && <div className={css.grip}><Dialog.Close render={<IconButton kind="quiet" icon="close" label="Close" />} /></div>}
          <div className={css.rail}>{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
