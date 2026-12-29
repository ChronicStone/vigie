import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as Base } from "@base-ui/react/dialog";
import { use, useCallback, useRef, type ReactNode } from "react";
import { Tell } from "../answer.ts";
import { Button, IconButton } from "../button.tsx";
import { useWayBack } from "../back.ts";
import css from "../dialog.module.css";
import { useLayer } from "../kit.tsx";
import { PixelIcon, type Kind } from "../pixel.tsx";
import { Place } from "../place.ts";
import { useRefusal } from "../refusal.ts";
import { InTrouble } from "../states.tsx";

type Opening = { open: boolean; onOpenChange: (open: boolean) => void };

/** Something to fill in or read before going on. The page behind waits. The cursor starts in the first field. */
export function Dialog({ open, onOpenChange, kind, mark, title, more, description, actions, children }: Opening & { /** What it is about: the shape of its icon, as on a block. Settings has none. */ kind: Kind; /** The sign of a company, in place of the icon. */ mark?: ReactNode; title: string; /** What is done to the thing as a whole: a More menu, beside Close. */ more?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useWayBack(open);
  const layer = useLayer();
  const popup = useRef<HTMLDivElement>(null);
  const isSet = use(Place) === "settings";
  return (
    <Base.Root open={open} onOpenChange={onOpenChange}>
      <Base.Portal container={layer}>
        <Base.Backdrop className={css.veil} />
        <Base.Popup ref={popup} className={css.dialog} data-set={isSet || undefined} data-keys-stay-here="" initialFocus={() => popup.current?.querySelector<HTMLElement>("input, textarea") ?? popup.current}>
          <header className={css.head}>
            {mark ?? (!isSet && <PixelIcon kind={kind} head />)}
            <Base.Title className={css.title}>{title}</Base.Title>
            {more}
            <Base.Close render={<IconButton kind="quiet" icon="close" label="Close" />} />
          </header>
          {description && <Base.Description className={css.text}>{description}</Base.Description>}
          <Refused />
          <div className={css.body}><Tell value={null}><Place value="block">{children}</Place></Tell></div>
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
  const isSet = use(Place) === "settings";
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal container={layer}>
        <AlertDialog.Backdrop className={css.veil} />
        <AlertDialog.Popup className={css.dialog} data-small="" data-set={isSet || undefined} data-keys-stay-here="">
          <header className={css.head}>
            {!isSet && <PixelIcon kind="alert" head />}
            <AlertDialog.Title className={css.title}>{title}</AlertDialog.Title>
          </header>
          <Refused />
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

/** What was pressed in it and refused is said under its name. */
function Refused() {
  const [refusal, place] = useRefusal();
  const box = useCallback((node: HTMLElement | null) => (node ? place(node.parentElement) : undefined), [place]);
  return <div ref={box}>{refusal && <Place value="block"><InTrouble of={refusal} /></Place>}</div>;
}
