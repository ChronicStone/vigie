/** Code that a page and a server have in common. Run by app-tells.test.ts. */
import { vigie } from "@vigiejs/sdk";

const emit = vigie.drain;
(globalThis as { toldInPage?: string }).toldInPage = String(emit({ level: "info", message: "opened" }));
