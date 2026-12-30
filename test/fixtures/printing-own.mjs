/** An app that wrote its own `stdout` before Vigie was there, to take something out of all that it prints. */
import { vigie } from "@vigiejs/sdk";

const { write } = process.stdout;
process.stdout.write = function (text, ...rest) {
  return write.call(this, String(text).replace(/raw-\w+/g, "***"), ...rest);
};
const { flush } = vigie.start({ service: "shop", url: process.env.VIGIE_URL });
process.stdout.write("till paid with raw-card\n");
console.log("console paid with raw-card", { order: 7, card: "raw-card" });
await new Promise((done) => setTimeout(done, 200));
await flush();
process.exit();
