/** A shop that logs what nobody may read, each way there is. Every value has `raw` in it, or is one that is known by its form. Run by lines-masked.test.ts. */
import { vigie } from "@vigiejs/sdk";
import bunyan from "bunyan";
import pino from "pino";
import winston from "winston";

const { flush } = vigie.start({ service: "shop" });
const said = {
  order: 7, password: "raw-1", hasPassword: true, buyer: { newPassword: "raw-2", client_secret: { of: "raw-3" }, name: "Ann" }, apiKey: "raw-4", headers: { authorization: "Basic raw-5", cookie: "sid=raw-6" }, list: [{ token: "raw-7" }],
  key: `sk_live_${"abcdefghijklmnopqrstuvwx"}`, jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", paidWith: "4242 4242 4242 4242", store: "postgres://shop:raw-8@db:5432/shop", mail: "ada@shop.example",
};
const texts = `with 4242424242424242 from postgres://shop:raw-9@db/shop, Bearer raw-10abcdefghijkl, "password":"raw-11", token=raw-12`;
const refused = Object.assign(new Error('Refused: password="raw-13" for ada@shop.example'), { secret: "raw-14" });
pino().info(said, `pino ${texts}`);
pino().error(refused, "pino refused");
winston.createLogger({ format: winston.format.json(), transports: [new winston.transports.Console()] }).info(`winston ${texts}`, said);
bunyan.createLogger({ name: "mails" }).info(said, `bunyan ${texts}`);
console.log("console", said);
console.log(`console ${texts}`);
console.log("list", [said], new Map([["password", "raw-15"]]));
console.error("console refused", refused);
console.table([{ order: 7, password: "raw-16", name: "Ann" }, { order: 8, password: "raw-17", name: "Bob" }]);
console.table({ password: "raw-18", order: 7 });
process.stdout.write(`${JSON.stringify({ level: "warn", msg: "by hand", ...said })}\n`);
process.stdout.write(`level=warn msg="in pairs" password=raw-19 order=7\n`);
vigie.drain({ level: "warn", message: `given ${texts}`, fields: said, error: refused });
await flush();
process.exit();
