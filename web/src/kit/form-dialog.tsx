import { useId, type FormEvent, type ReactNode } from "react";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import css from "./form-dialog.module.css";
import type { Kind } from "./pixel.tsx";

/** What an action of the page knows of itself: `useDo` and `useAct` answer it. */
export interface Doing { working: boolean; /** Why it was refused, in words. */ wrong?: string; /** Something it asks before going on: to sign in again. */ again?: ReactNode }

/**
 * A form is a dialog: its fields, Cancel, and one white button that says what it does. Enter sends it.
 * The button is never off: pressed too early, the fields say what is missing. A refusal has one place, over the buttons.
 */
export function FormDialog({ title, kind, save = "Save", doing, more, onSave, onClose, children }: { title: string; kind: Kind; /** "Create key", never "OK". */ save?: string; doing?: Doing; /** What is done to the thing as a whole: a menu, in the header. */ more?: ReactNode; onSave: () => void; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const send = (event: FormEvent) => { event.preventDefault(); event.stopPropagation(); if (!doing?.working) onSave(); };
  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} kind={kind} title={title} more={more} actions={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" form={id} working={doing?.working}>{save}</Button></>}>
        <form id={id} className={css.form} noValidate onSubmit={send}>
          {children}
          {doing?.wrong && <p className={css.wrong} role="alert">{doing.wrong}</p>}
        </form>
      </Dialog>
      {doing?.again}
    </>
  );
}
