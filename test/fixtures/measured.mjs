/** An app that nothing of ours is written in: it answers a request, asks its database and calls a provider. Ends when it is told to. */
import { createRequire } from "node:module";
import pg from "pg";

/** As Express and Nest have it. */
const http = createRequire(import.meta.url)("node:http");
const pool = new pg.Pool({ host: "127.0.0.1", port: Number(process.env.PG_PORT), user: "shop", database: "shop" });
const server = http.createServer(async ({ url }, response) => {
  if (url === "/orders") {
    await pool.query("select 1 where $1 = 1", ["ann@shop.example"]);
    await (await fetch(`http://127.0.0.1:${server.address().port}/stock`)).text();
  }
  response.end("ok");
});
server.listen(0, "127.0.0.1", () => console.log(`port ${server.address().port}`));
