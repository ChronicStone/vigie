import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as Base } from "@base-ui/react/dialog";
import { useRef, type ReactNode } from "react";
import { Button, IconButton } from "../button.tsx";
import { useWayBack } from "../back.ts";
import css from "../dialog.module.css";
import { useFlat, useLayer } from "../kit.tsx";
import { PixelCross, PixelIcon, type Kind } from "../pixel.tsx";
import { Place } from "../place.ts";

type Opening = { open: boolean; onOpenChange: (open: boolean) => void };

/** Something to fill in or read before going on. The page behind waits. The cursor starts in the first field. */
export function Dialog({ open, onOpenChange, kind, mark, title, more, description, actions, children }: Opening & { /** What it is about: the shape of its icon, as on a block. In Settings there is none. */ kind: Kind; /** The sign of a company, before its name. */ mark?: ReactNode; title: string; /** What is done to the thing as a whole: a More menu, beside Close. */ more?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useWayBack(open);
  const layer = useLayer();
  const flat = useFlat();
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Base.Root open={open} onOpenChange={onOpenChange}>
      <Base.Portal container={layer}>
        <Base.Backdrop className={css.veil} />
        <Base.Popup ref={popup} className={css.dialog} data-keys-stay-here="" initialFocus={() => popup.current?.querySelector<HTMLElement>("input, textarea") ?? popup.current}>
          <header className={css.head}>
            {flat ? mark : <PixelIcon kind={kind} head />}
            <Base.Title className={css.title}>{title}</Base.Title>
            {more}
            <Base.Close render={flat ? <button type="button" className={css.close} aria-label="Close"><PixelCross /></button> : <IconButton kind="quiet" icon="close" label="Close" />} />
          </header>
          {description && <Base.Description className={css.text}>{description}</Base.Description>}
          <div className={css.body}><Place value="block">{children}</Place></div>
          {actions && <footer className={css.actions}>{actions}</footer>}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

/** Asks before something that cannot be taken back. The safe answer has the focus. */
export function Confirm({ open, onOpenChange, title, children, action, keep, working, onConfirm }: Opening & { title: string; /** What will happen, in plain words. */ children: ReactNode; /** "Cancel run", never "OK". */ action: string; /** "Keep it" */ keep: string; working?: boolean; onConfirm: () => void }) {
  useWayBack(open);
  const layer = useLayer();
  const flat = useFlat();
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal container={layer}>
        <AlertDialog.Backdrop className={css.veil} />
        <AlertDialog.Popup className={css.dialog} data-small="" data-keys-stay-here="">
          <header className={css.head}>
            {!flat && <PixelIcon kind="alert" head />}
            <AlertDialog.Title className={css.title}>{title}</AlertDialog.Title>
          </header>
          <AlertDialog.Description className={css.text}>{children}</AlertDialog.Description>
          <footer className={css.actions}>
            <AlertDialog.Close render={<Button kind="quiet">{keep}</Button>} />
            <Button kind="primary" working={working} onClick={onConfirm}>{action}</Button>
          </footer>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
