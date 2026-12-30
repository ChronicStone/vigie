/** One line in the types of your page, beside `vite/client`: what only the server may send does not compile there. */
import "./names.ts";

declare module "./names.ts" {
  interface Here { client: true }
}
