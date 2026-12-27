import { expect, test } from "bun:test";
import { saysOf } from "../../server/lib/line-says.ts";

test("a line is never empty: what was recorded is said", () => {
  const event = (attrs: Record<string, string>, kind = "operation") => saysOf({ body: "", kind, attrs });
  expect(saysOf({ body: "Order paid", kind: "operation", attrs: { operation: "page.viewed" } })).toBe("Order paid");
  expect(event({ operation: "page.viewed", "route.pattern": "/cart", durationMs: "1041.2" })).toBe("Viewed /cart");
  expect(event({ operation: "cart.sync" })).toBe("cart.sync");
  expect(event({ operation: "seed" })).toBe("seed");
  expect(event({ method: "GET", "route.pattern": "/v1/cart", status: "200", durationMs: "39.6" }, "request")).toBe("GET /v1/cart 200 in 40ms");
  expect(event({ "task.kind": "receipts.email", outcome: "ok", durationMs: "154" }, "task")).toBe("job receipts.email ok in 154ms");
  expect(event({}, "log")).toBe("No message");
  expect(saysOf({ body: "  ", kind: "log" })).toBe("No message");
});
