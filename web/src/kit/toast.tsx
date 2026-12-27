import { popups, usePopups } from "./later.ts";

/** One short line at the bottom of the page: what an action did where nothing on the page shows it, or why it did not. */
export const toast = (text: string) => void popups().then((parts) => parts.toast(text), () => {});

export function Toaster() {
  const parts = usePopups();
  return parts && <parts.Toaster />;
}
