import type { ComponentProps } from "react";
import { useOpenPopups, usePopups } from "./later.ts";
import type * as Popups from "./popups/dialog.tsx";

/** Something to fill in or read before going on. The page behind waits. The cursor starts in the first field, and goes back to where it was. */
export function Dialog(dialog: ComponentProps<typeof Popups.Dialog>) {
  const parts = usePopups();
  return parts ? <parts.Dialog {...dialog} /> : dialog.open && <Ask />;
}

/** Asks before something that cannot be taken back. The safe answer has the focus. */
export function Confirm(confirm: ComponentProps<typeof Popups.Confirm>) {
  const parts = usePopups();
  return parts ? <parts.Confirm {...confirm} /> : confirm.open && <Ask />;
}

/** One is open and its parts are not there: they are asked for now, and not when the page rests. */
const Ask = () => { useOpenPopups(); return null; };
