import { Toast } from "@base-ui/react/toast";
import css from "../toast.module.css";

const manager = Toast.createToastManager();

/** One short line at the bottom of the page: what an action did where nothing on the page shows it, or why it did not. Long enough on screen to be read. */
export const toast = (text: string) => void manager.add({ description: text, timeout: Math.max(3000, text.length * 80) });

export function Toaster() {
  return (
    <Toast.Provider toastManager={manager}>
      <Toast.Viewport className={css.place}><List /></Toast.Viewport>
    </Toast.Provider>
  );
}

function List() {
  return Toast.useToastManager().toasts.map((one) => (
    <Toast.Root key={one.id} toast={one} className={css.toast} swipeDirection={["down", "right"]}>
      <Toast.Description className={css.words} />
    </Toast.Root>
  ));
}
