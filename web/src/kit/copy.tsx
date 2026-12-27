import { useEffect, useState } from "react";
import { Button, type ButtonKind } from "./button.tsx";
import { CodeLine } from "./code.tsx";
import type { Lang } from "./highlighter.ts";
import css from "./states.module.css";
import { toast } from "./toast.tsx";

/** Whether the browser took it. It has no clipboard to write to where Vigie is served in plain http, as on a server of one's own: there it is copied as by hand. */
export async function toClipboard(text: string | Promise<string>): Promise<boolean> {
  const { clipboard } = navigator as { clipboard?: Clipboard };
  // Text that is still to come is handed over at once: Safari lets a page copy in the press itself, and no more once a server has answered.
  if (clipboard) return (typeof text === "string" ? clipboard.writeText(text) : clipboard.write([new ClipboardItem({ "text/plain": text.then((came) => new Blob([came], { type: "text/plain" })) })])).then(() => true, () => false);
  const value = await text;
  const before = document.activeElement as HTMLElement | null;
  const field = Object.assign(document.createElement("textarea"), { value, readOnly: true });
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position:fixed;opacity:0";
  // A dialog keeps the focus inside: so the field goes there.
  (before?.closest("[role=dialog], [role=alertdialog]") ?? document.body).append(field);
  field.select();
  // The only way there is without a clipboard.
  const took = document.execCommand("copy");
  field.remove();
  before?.focus({ preventScroll: true });
  return took;
}

const REFUSED = "Select it and copy";
/** Copies, and says so for a moment: "Copied", or what is left to do when the browser refuses. Of text that never came nothing is said here. */
export function useCopied() {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const later = setTimeout(() => setSaid(""), 1600);
    return () => clearTimeout(later);
  }, [said]);
  const copy = (text: string | Promise<string>) => void toClipboard(text).then(async (took) => { await text; setSaid(took ? "Copied" : REFUSED); }).catch(() => {});
  return [said, copy] as const;
}

/** Copies `text`. The answer is on the button, "Copied", for a moment. */
export function CopyButton({ text, kind, children = "Copy" }: { text: string; kind?: ButtonKind; children?: string }) {
  const [said, copy] = useCopied();
  return <Button kind={kind} icon={said === "Copied" ? "check" : undefined} onClick={() => copy(text)}>{said || children}</Button>;
}

/** The one line that does it, to paste. */
export function CopyLine({ lang, children }: { lang: Lang; children: string }) {
  return <div className={css.line}><CodeLine lang={lang}>{children}</CodeLine><CopyButton text={children} /></div>;
}

/** The same from a menu, which is gone once it is pressed: a toast answers. */
export const copyText = (text: string) => void toClipboard(text).then((took) => toast(took ? "Copied" : REFUSED));
