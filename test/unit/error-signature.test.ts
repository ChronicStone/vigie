import { describe, expect, test } from "bun:test";
import { framesOf, ownFrames, signatureOf, stableFile, stem } from "../../server/lib/error-signature.ts";

const thrown = (name: string, message: string, ...frames: string[]) => signatureOf(name, message, [`${name}: ${message}`, ...frames.map((frame) => `    at ${frame}`)].join("\n"));

describe("the same bug after another build", () => {
  test("lines that moved, another bundle name, another folder", () => {
    const before = thrown("TypeError", "x is undefined", "ship (/app/dist/orders-a1b2c3d4.js:12:9)", "async pay (/app/dist/cart-BxYzAbCd.js:40:1)", "node:internal/process/task_queues:95:5");
    expect(thrown("TypeError", "x is undefined", "ship (/app/dist/orders-e5f6a7b8.js:300:2)", "async pay (/app/dist/cart-QwErTyUi.js:1:7)")).toBe(before);
    expect(thrown("TypeError", "x is undefined", "ship (https://acme.example/app/dist/orders-e5f6a7b8.js?v=3:300:2)", "async pay (/app/dist/cart-QwErTyUi.js:1:7)")).toBe(before);
  });

  test("functions a minifier renames say nothing, so the message does", () => {
    const before = thrown("TypeError", "Cannot read properties of undefined (reading 'total')", "t (/assets/index-a1b2c3d4.js:1:9120)", "Object.n (/assets/index-a1b2c3d4.js:1:200)");
    expect(thrown("TypeError", "Cannot read properties of undefined (reading 'total')", "aB (/assets/index-Zz9f6a7b.js:1:88)", "e (/assets/index-Zz9f6a7b.js:1:3)")).toBe(before);
    expect(thrown("TypeError", "cart is not a function", "t (/assets/index-a1b2c3d4.js:1:9120)")).not.toBe(before);
  });

  test.each([
    ["/app/dist/orders-a1b2c3d4.js:12:9", "/app/dist/orders-*.js"],
    ["/app/dist/chunk-fvqqxzsk.js:1:1", "/app/dist/chunk-*.js"],
    ["https://acme.example/_next/static/9f8e7d6c5b4a/page.js:3:1", "/_next/static/*/page.js"],
    ["file:///app/src/checkout-service.ts:3:1", "/app/src/checkout-service.ts"],
    ["/app/src/my-Checkout.ts:3:1", "/app/src/my-Checkout.ts"],
    ["/app/main.py", "/app/main.py"],
  ])("%s", (file, stable) => expect(stableFile(file)).toBe(stable));
});

describe("the same bug in three browsers", () => {
  const at = "https://acme.example/assets/cart-abc12345.js";
  // As each of them wrote it, from one file.
  const chrome = ["Cannot read properties of null (reading 'lines')", `TypeError: Cannot read properties of null (reading 'lines')\n    at lineTotal (${at}:1:40)\n    at get size (${at}:3:64)\n    at Cart.open (${at}:3:33)`] as const;
  test("Chrome, Safari and Firefox", () => {
    const one = signatureOf("TypeError", ...chrome);
    expect(signatureOf("TypeError", 'can\'t access property "lines", order is null', `lineTotal@${at}:1:27\nget size@${at}:3:64\nasync*Cart.open@${at}:3:33`)).toBe(one);
    expect(signatureOf("TypeError", "null is not an object (evaluating 'order.lines')", `lineTotal@${at}:1:39\nget size@${at}:3:66\nasync Cart.open@${at}:3:41`)).toBe(one);
  });

  test("a function without a name has none in Firefox either", () => {
    const said = signatureOf("TypeError", "x", `TypeError: x\n    at lineTotal (${at}:1:40)\n    at ${at}:4:99\n    at Array.forEach (<anonymous>)\n    at addAll (${at}:4:86)`);
    expect(signatureOf("TypeError", "x", `lineTotal@${at}:1:27\naddAll/<@${at}:4:108\naddAll@${at}:4:86`)).toBe(said);
    expect(signatureOf("TypeError", "x", `lineTotal@${at}:1:39\n@${at}:4:108\nforEach@[native code]\naddAll@${at}:4:93`)).toBe(said);
  });
});

describe("two bugs stay two", () => {
  test("thrown by the same helper, from two places", () => {
    const from = (place: string) => thrown("Error", "Expected a value", "must (/app/src/must.ts:3:9)", `${place} (/app/src/${place}.ts:8:3)`);
    expect(from("refund")).not.toBe(from("ship"));
  });

  test("with only library code in the stack, the message tells them apart", () => {
    const failed = (message: string) => thrown("Error", message, "Client.query (/app/node_modules/pg/lib/client.js:526:17)", "process.processTicksAndRejections (node:internal/process/task_queues:105:5)");
    expect(failed("connect ECONNREFUSED 10.0.0.4:5432")).toBe(failed("connect ECONNREFUSED 10.0.0.9:5432"));
    expect(failed("connect ECONNREFUSED 10.0.0.4:5432")).not.toBe(failed("canceling statement due to timeout"));
  });
});

describe("a message without what changes in it", () => {
  test.each([
    ["Order order_7781 was refused by adyen", "Order ? was refused by adyen"],
    ["No parcel for 3f2504e0-4f89-11d3-9a0c-0305e82c3301", "No parcel for ?"],
    ["Mail to lea.martin+shop@acme.example bounced after 12 tries", "Mail to ? bounced after ? tries"],
    ["GET https://api.acme.example/v1/orders/12 answered 503", "GET ? answered ?"],
    ["Key 'John Smith' doesn't exist in the users' list", "Key ? doesn't exist in the users' list"],
    ["ids 1, 2, 3 are gone", "ids ? are gone"],
    ["Card refused\n    at pay", "Card refused"],
    ["connect ECONNREFUSED ***.***.***.12:443", "connect ECONNREFUSED ?"],
    ["connect ECONNREFUSED 10.0.4.12:443", "connect ECONNREFUSED ?"],
  ])("%s", (message, words) => expect(stem(message)).toBe(words));
});

test.each([
  ["Python, whose newest call is last", 'Traceback (most recent call last):\n  File "/app/main.py", line 42, in <module>\n    run()\n  File "/app/orders.py", line 9, in ship\n    raise ValueError\n  File "/usr/lib/python3.12/json/decoder.py", line 1, in decode\nValueError: no label', [{ fn: "ship", file: "/app/orders.py" }, { fn: "", file: "/app/main.py" }]],
  ["Java", "com.acme.NoLabel: none\n\tat com.acme.Orders.ship(Orders.java:42)\n\tat java.base/java.lang.Thread.run(Thread.java:833)", [{ fn: "com.acme.Orders.ship", file: "Orders.java" }]],
  [".NET", "Acme.NoLabel: none\n   at Acme.Orders.Ship(String id) in /src/Orders.cs:line 42\n   at System.Threading.Tasks.Task.Run()", [{ fn: "Acme.Orders.Ship", file: "/src/Orders.cs" }]],
  ["Go", "panic: none\n\ngoroutine 1 [running]:\nmain.ship(0xc000010000)\n\t/app/orders.go:42 +0x1d\nmain.main()\n\t/app/main.go:9 +0x2f", [{ fn: "main.ship", file: "/app/orders.go" }, { fn: "main.main", file: "/app/main.go" }]],
  ["Ruby", "app/orders.rb:12:in `ship'\n\tfrom app/cart.rb:3:in 'Cart#pay'", [{ fn: "ship", file: "app/orders.rb" }, { fn: "Cart#pay", file: "app/cart.rb" }]],
  ["PHP", "#0 /app/Orders.php(12): Orders->ship('x')\n#1 /app/vendor/slim/App.php(3): Slim\\App->run()", [{ fn: "Orders->ship", file: "/app/Orders.php" }]],
  ["Firefox", "ship@https://acme.example/src/orders.js:12:9\npay@https://acme.example/src/cart.js:4:1", [{ fn: "ship", file: "/src/orders.js" }, { fn: "pay", file: "/src/cart.js" }]],
])("%s", (_, stack, frames) => expect(ownFrames(stack)).toEqual(frames));

describe("the frames as they are read", () => {
  test("each with its file, its line and whose code it is, the nearest first", () => {
    expect(framesOf("TypeError: x\n    at Payment.charge (/app/src/payment.ts:41:9)\n    at async Object.handler (/app/node_modules/fastify/lib/handleRequest.js:137:22)\n    at https://shop.example/assets/cart.js:12:3")).toEqual([
      { fn: "Payment.charge", file: "/app/src/payment.ts", line: 41, own: true },
      { fn: "handler", file: "/app/node_modules/fastify/lib/handleRequest.js", line: 137, own: false },
      { fn: "", file: "/assets/cart.js", line: 12, own: true },
    ]);
  });
  test("Python turns the newest call to the top, .NET and PHP write the line their own way", () => {
    expect(framesOf('Traceback (most recent call last):\n  File "/app/main.py", line 42, in <module>\n  File "/app/orders.py", line 9, in ship').map(({ fn, file, line }) => `${fn} ${file} ${line}`)).toEqual(["ship /app/orders.py 9", " /app/main.py 42"]);
    expect(framesOf("Acme.NoLabel: none\n   at Acme.Orders.Ship(String id) in /src/Orders.cs:line 42")).toEqual([{ fn: "Acme.Orders.Ship", file: "/src/Orders.cs", line: 42, own: true }]);
    expect(framesOf("#0 /app/Orders.php(12): Orders->ship('x')")).toEqual([{ fn: "Orders->ship", file: "/app/Orders.php", line: 12, own: true }]);
  });
  test("nothing without a stack, and no more than sixty of a very long one", () => {
    expect(framesOf(undefined)).toEqual([]);
    expect(framesOf(`E: x\n${"    at a (/app/a.ts:1:1)\n".repeat(400)}`)).toHaveLength(60);
  });
});
