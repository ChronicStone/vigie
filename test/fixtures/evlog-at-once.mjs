/** An app that has started, with no address, and a test whose first word comes in the turn that opens it. */
import { vigie } from "@vigiejs/sdk";
import { createLogger, initLogger } from "evlog";

initLogger({ silent: true, drain() {} });
vigie.start({ service: "shop" });
await new Promise((done) => setTimeout(done, 200));
const heard = vigie.test();
createLogger({ operation: "stock.count", rows: 3 }).emit();
console.log(JSON.stringify(heard.lines.map(({ event }) => event.rows)));
process.exit();
