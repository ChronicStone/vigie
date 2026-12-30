import { expect, test } from "bun:test";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import Redis from "ioredis";
import { followSends, keyPattern, statementPattern } from "../../sdk/redis.ts";

test("a key says which part of the app it is, and never whom it is of", () => {
  const folded = {
    "cache:products": "cache:products",
    "cart:4812:lines": "cart:*:lines",
    "limit:login:ann@shop.example": "limit:login:*",
    "limit:login:ann%40shop.example": "limit:login:*",
    "limit:203.0.113.9:minute": "limit:*:minute",
    "limit:2001:db8:1:1::5": "limit:*",
    "limit:2001:db8:0:0:1:2:3:4/pages": "limit:*/pages",
    "limit:::ffff:203.0.113.9": "limit:*",
    "user/3f2b8c1e-94d1-4f0a-8b1e-2a9c7d5e6f70": "user/*",
    "sms:+33612345678": "sms:*",
    "session:s3cr3tS3cr3tS3cr3tS3cr3t": "session:*",
    "bull:receipts:wait": "bull:receipts:wait",
    "{shop}:v2:prices": "{shop}:v2:prices",
  };
  for (const [key, pattern] of Object.entries(folded)) expect(keyPattern(key), key).toBe(pattern);
  expect(keyPattern(Buffer.from("cart:12"))).toBe("cart:*");
  expect(keyPattern(undefined)).toBe("");
  // As the instrumentation of OpenTelemetry writes them.
  expect(["get session:8f2c11d0aa42b7e9", "set cart:12 [1 other arguments]", 'evalsha 5ab4 1 bull:shipping:wait \u0007\ufffd{"order":"771"}'].map(statementPattern)).toEqual(["get session:*", "set cart:* [1 other arguments]", "evalsha 5ab4 * bull:shipping:wait"]);
  expect(keyPattern(`a:${"b".repeat(9_999)}`).length).toBeLessThanOrEqual(120);
});

test("each command is one step, without a value, and what it gives and throws stays the same", async () => {
  // Enough of Redis: OK to all, and no to what says so.
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", (data) => {
      const text = data.toString();
      for (const one of text.split(/(?=^\*\d+\r\n)/m).filter(Boolean)) socket.write(one.includes("refused") ? "-WRONGTYPE Operation against SECRET\r\n" : "+OK\r\n");
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const steps: { name: string; attributes: Record<string, unknown>; status?: object; ends: number }[] = [];
  let isWorking = true;
  const make = (name: string, { attributes }: { attributes: Record<string, unknown> }) => {
    if (!isWorking) return undefined;
    const step: (typeof steps)[number] = { name, attributes, ends: 0 };
    steps.push(step);
    return { setStatus: (status: object) => (step.status = status), setAttributes: (more: object) => Object.assign(attributes, more), end: () => void step.ends++ };
  };
  // Before it is connected: what waits passes by twice.
  class Client extends Redis {}
  Client.prototype.sendCommand = Redis.prototype.sendCommand;
  const redis = new Client({ port: (server.address() as AddressInfo).port, host: "127.0.0.1", enableReadyCheck: false, maxRetriesPerRequest: 0 });
  followSends(Client, make);
  followSends(redis, make);
  try {
    expect(await redis.set("cart:12", "SECRET")).toBe("OK");
    await redis.eval("return 'SECRET'", 1, "stock:9", "SECRET");
    await redis.call("AUTH", "SECRET");
    await redis.publish("orders", "SECRET");
    await redis.multi().set("a", "SECRET").incr("b").exec().catch(() => {});
    await expect(redis.get("refused")).rejects.toThrow("WRONGTYPE Operation against SECRET");
    expect(steps.map(({ attributes }) => attributes["db.statement"]).slice(0, 4)).toEqual(["set cart:*", "eval stock:*", "publish orders", "multi"]);
    expect(steps.map(({ name }) => name)).toContain("redis incr");
    expect(steps.every(({ ends }) => ends === 1)).toBe(true);
    expect(steps.at(-1)).toMatchObject({ name: "redis get", status: { code: 2, message: "WRONGTYPE" }, attributes: { "db.system": "redis", "error.type": "WRONGTYPE" } });
    expect(JSON.stringify(steps)).not.toContain("SECRET");
    const before = steps.length;
    isWorking = false;
    await redis.get("a");
    isWorking = true;
    // Once OpenTelemetry follows it, these would be second ones.
    Client.prototype.sendCommand = Object.assign(((send) => function (this: Client, ...given: Parameters<typeof send>) { return send.apply(this, given); })(Client.prototype.sendCommand), { __wrapped: true });
    await redis.get("a");
    expect(steps).toHaveLength(before);
  } finally {
    redis.disconnect();
    server.close();
  }
});
