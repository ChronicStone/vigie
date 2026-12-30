/** A shop that asks its e-mail provider how a mail went. A 404 is "not yet" for the detail of a mail, and a failure for anything else. Run by expected-answer.test.ts. */
import { createServer } from "node:http";
import { vigie } from "@vigiejs/sdk";

const provider = createServer((_, response) => response.writeHead(404).end("not found"));
await new Promise((done) => provider.listen(0, "127.0.0.1", done));
const { port } = provider.address();
const { flush } = vigie.start({ service: "shop", providers: { "127.0.0.1": { name: "Mail", operations: { "GET /insights/:id": { name: "insights.get", expected: [404] }, "GET /mails/:id": "mails.get" } } } });

const ask = async (path) => {
  const answer = await fetch(`http://127.0.0.1:${port}${path}`);
  return answer.ok ? answer.text() : null;
};
/** The client of a provider that throws what is no success. */
const orThrow = async () => {
  throw Object.assign(new Error("Request failed for ann@shop.example"), { response: { status: 404 } });
};
await vigie.run("mails.follow", { id: "m_1" }, async () => {
  await ask("/insights/12");
  await ask("/insights/13");
  await ask("/mails/12");
  await vigie.call("Mail", { operation: "events.get", expected: [404] }, orThrow).catch(() => null);
  vigie.call("Mail", { operation: "stats.get", status: 404, durationMs: 3, expected: [404] });
});
provider.close();
await flush();
