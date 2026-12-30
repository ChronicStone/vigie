/** A server that is told to stop while a request has no answer yet, and has written an error about it. Run by leaving.test.ts. */
import { createServer } from "node:http";
import pino from "pino";

const orders = pino({ name: "orders" });
const server = createServer(() => {
  orders.error(new Error("No stock"), "not paid");
  process.kill(process.pid, "SIGTERM");
});
server.listen(0, "127.0.0.1", () => fetch(`http://127.0.0.1:${server.address().port}/pay`).catch(() => {}));
