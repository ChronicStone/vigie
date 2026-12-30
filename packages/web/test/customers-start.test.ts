/** The handler and the server functions of TanStack Start are followed from outside: who pays in one is on the request that called it. */
import { test } from "bun:test";
import { open } from "../src/server/send.ts";
import { handler } from "../src/server/start.ts";
import { serverFunction } from "../src/server/tanstack-router.ts";
import { neverMixed, pay } from "./support/customers.ts";

test("in TanStack Start, two customers at the same moment never mix", async () => {
  open({ service: "shop", url: "" });
  const payOrder = serverFunction((_, run) => run)({ id: "f00d", name: "payOrder_createServerFn_handler" }, (who) => pay(who as string)) as typeof pay;
  const answer = handler(() => async (request) => Response.json(await payOrder(((await request.json()) as { who: string }).who)))();
  await neverMixed(async (who) => (await answer(new Request("https://shop.example/_serverFn/f00d", { method: "POST", body: JSON.stringify({ who }) }))).text(), "/_serverFn/payOrder");
});
