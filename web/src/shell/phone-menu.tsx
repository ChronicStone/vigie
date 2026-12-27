import { Dialog } from "@base-ui/react/dialog";
import { useRef } from "react";
import { Hidden, IconButton } from "../kit/index.ts";
import { useLayer } from "../kit/kit.tsx";
import type { ShellData } from "./data.ts";
import css from "./shell.module.css";
import { Side } from "./side.tsx";

/** The places, on a phone: over the page, and gone once one is chosen. */
export default function PhoneMenu({ open, onOpenChange, shell, onFind }: { open: boolean; onOpenChange: (open: boolean) => void; shell: ShellData | undefined; onFind: () => void }) {
  const layer = useLayer();
  const menu = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={layer}>
        <Dialog.Popup ref={menu} initialFocus={menu} className={css.menu}>
          <Dialog.Title render={<Hidden>Menu</Hidden>} />
          <Side phone shell={shell} onFind={onFind} onLeave={() => onOpenChange(false)} />
          <span className={css.close}><Dialog.Close render={<IconButton kind="quiet" icon="close" label="Close" />} /></span>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
