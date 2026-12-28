import { expect, test } from "bun:test";
import { lineOf, toldBy } from "../../web/src/logs/lines.tsx";

test("a line leaves out what its columns say, and only when they say the same", () => {
  const said = { body: "GET /v1/cart 200 in 69ms", status: 200, duration: 69.4 };
  expect(lineOf(said)).toBe("GET /v1/cart");
  expect(lineOf({ body: "job receipts.email ok in 300ms", status: 0, duration: 300 })).toBe("job receipts.email ok");
  expect(lineOf({ ...said, status: 500 })).toBe(said.body);
  expect(lineOf({ ...said, duration: 0 })).toBe(said.body);
  expect(lineOf({ body: "Sent 404", status: 0, duration: 0 })).toBe("Sent 404");
  expect(lineOf({ body: " 200", status: 200, duration: 0 })).toBe(" 200");
  expect(lineOf({ body: "Error: two\nlines 500 in 12ms", status: 500, duration: 12 })).toBe("Error: two\nlines");
});

test("a column is there when one line has something to say in it", () => {
  const row = { service: "api", status: 0, duration: 0 } as Parameters<typeof toldBy>[0][number];
  expect(toldBy([row, row])).toEqual({ service: 0, shared: "", status: false, took: false });
  expect(toldBy([row, { ...row, service: "worker", status: 404, duration: 2 }])).toEqual({ service: 6, shared: "", status: true, took: true });
  const named = (...names: string[]) => toldBy(names.map((service) => ({ ...row, service })));
  expect(named("shop-api", "shop-worker", "shop-web")).toMatchObject({ service: 6, shared: "shop-" });
  expect(named("eu-shop-api", "eu-shop-api-old")).toMatchObject({ service: 7, shared: "eu-shop-" });
  expect(named("shop", "shop-api")).toMatchObject({ service: 8, shared: "" });
});
