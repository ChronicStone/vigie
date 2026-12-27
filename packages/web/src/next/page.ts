import { page } from "../page/here.ts";
import { type Named, startNamed } from "../page/named.ts";
import { asWritten } from "./written.ts";
import { DIFFERS, whenAlive } from "../wraps/react.ts";

// Before the page part listens: React says so as an error of the page.
addEventListener("error", ({ error }: { error: (Error & { digest?: string }) | null }) => {
  if (!error) return;
  if (DIFFERS.test(error.message)) page()?.mismatch("", undefined, error);
  // It was thrown on the server, which said what it is. The page only has its number.
  else if (error.digest) page()?.known(error);
}, true);

/** Loaded by Next before it brings its page to life. Its options are written here when the app is built. */
startNamed(JSON.parse(process.env.VIGIE_PAGE ?? "{}") as Named, process.env.NODE_ENV === "development" ? asWritten : undefined);
const over = page()?.hydrating();
if (over) whenAlive(document, over);

/** Next calls it when someone asks for another page. */
export function onRouterTransitionStart(to: string) {
  if (new URL(to, location.href).pathname !== location.pathname) page()?.going();
}
