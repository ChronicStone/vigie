import { expect, test } from "bun:test";
import { Inngest } from "inngest";
import { text, vigie } from "../../sdk/index.ts";
import { vigieInngest } from "../../sdk/inngest.ts";
import { within } from "../../sdk/runtime.ts";

test("an event given to Inngest says which request asked, and nothing of the customer", async () => {
  const customer = vigie.context({ customerId: text(), email: text(), company: text() });
  const sent: string[] = [];
  const fetched = async (_: unknown, init?: RequestInit) => (sent.push(JSON.stringify([init?.body, [...new Headers(init?.headers)]])), Response.json({ ids: ["1"], status: 200 }));
  const shop = new Inngest({ id: "shop", eventKey: "k", isDev: false, middleware: [vigieInngest()], fetch: fetched as never });
  const send = () => shop.send({ name: "shop/paid", data: { order: "7781" } });
  await within({ trace: "ab".repeat(16), user: "u_ada", request: "r1" }, () => (customer.set({ customerId: "c_ada", email: "ada@shop.example", company: "Ada Lights" }), send()));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("ab".repeat(16));
  expect(sent[0]).toContain("7781");
  expect(sent[0]).not.toMatch(/u_ada|c_ada|ada@|Ada Lights/);
});
