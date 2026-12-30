/** Calls hosts of the internet, which are all this process. The register follows it. */
import { createServer, get } from "node:http";
import { place } from "@vigiejs/sdk/app";

const got = [];
const server = createServer((request, response) => {
  got.push([request.headers.host.split(":")[0], Boolean(request.headers.traceparent)]);
  response.end("ok");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const { settled } = place();
settled.own.push("orders.shop.example");
settled.providers.push({ host: "api.courier.example", name: "Courier" });
const lookup = (_, options, done) => (options.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4));
for (const host of ["api.shop.example", "api.shop.example", "orders.shop.example", "api.courier.example", "localhost"]) await new Promise((done) => get({ host, port: server.address().port, path: "/", lookup }, (answer) => answer.resume().on("end", done)));
console.log(JSON.stringify(got));
process.exit(0);
