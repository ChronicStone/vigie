/** What `next start` does when it is told to stop and has nothing in hand: it ends its process in the same millisecond. */
import { register } from "../../src/next/register.ts";
import { sender } from "../../src/server/send.ts";
import { ambient } from "../../../../sdk/runtime.ts";

register();
ambient();
await new Promise((done) => setTimeout(done, 100));
console.log("an order is taken");
sender()!.send({ message: "the last request" });
await new Promise((done) => setTimeout(done, 60));
process.on("SIGTERM", () => setImmediate(() => process.exit(143)));
process.kill(process.pid, "SIGTERM");
