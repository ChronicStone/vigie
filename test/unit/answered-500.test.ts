/** What an answer says of a request, whatever the framework. */
import { expect, test } from "bun:test";
import { hostOf } from "../../sdk/host.ts";
import { vigie } from "../../sdk/index.ts";

test("in any framework, an answer of 500 is an error, also when nothing was thrown", () => {
  using telemetry = vigie.test();
  const shop = hostOf({ name: "shop-http", version: 1 });
  for (const status of [200, 500, 404]) shop.request({ method: "GET", route: "/orders", headers: new Headers() }).end({ status });
  expect(telemetry.requests.map(({ status, event }) => [status, event.level, event.reason])).toEqual([[200, "info", undefined], [500, "error", "HTTP_500"], [404, "info", "HTTP_404"]]);
});
