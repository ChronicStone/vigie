/** What is done once a request is answered. */
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "bun:test";
import { answeredNow, whenAnswered } from "../../sdk/answered.ts";

const answer = () => Object.assign(new EventEmitter(), { writableFinished: true, headersSent: true, destroyed: false });

test("one that leaves may ask that all leave now, and each still leaves once, in its turn", async () => {
  const left: string[] = [];
  whenAnswered(answer() as never, () => () => (left.push("a"), answeredNow()));
  whenAnswered(answer() as never, () => () => {
    left.push("b");
    throw new Error("It broke as it left.");
  });
  whenAnswered(answer() as never, () => () => void left.push("c"));
  answeredNow();
  expect(left).toEqual(["a", "b", "c"]);
  await new Promise((done) => setImmediate(done));
  expect(left).toEqual(["a", "b", "c"]);
});

test("a live connection took until it opened, and any other answer until it was over", async () => {
  const asked = async (method: string, accept: string) => {
    let took = -1;
    let how = "";
    const response = Object.assign(new EventEmitter(), { writableFinished: false, headersSent: false, destroyed: false, req: { method, headers: { accept }, socket: {} }, writeHead: (status: number) => status });
    const began = performance.now();
    whenAnswered(response as never, (over, at) => () => void ([how, took] = [over, at - began]));
    await Bun.sleep(10);
    expect(response.writeHead(200)).toBe(200);
    await Bun.sleep(60);
    response.emit("close");
    answeredNow();
    return { how, isShort: took >= 9 && took < 50 };
  };
  expect(await asked("GET", "text/event-stream")).toEqual({ how: "answered", isShort: true });
  expect(await asked("POST", "application/json, text/event-stream")).toEqual({ how: "left", isShort: false });
  expect(await asked("GET", "text/html, */*")).toEqual({ how: "left", isShort: false });
});

test("a head that could not be written opened nothing", () => {
  const response = Object.assign(new EventEmitter(), { writableFinished: false, headersSent: false, destroyed: false, req: { method: "GET", headers: { accept: "text/event-stream" }, socket: {} }, writeHead: () => { throw new TypeError("Invalid header"); } });
  let how = "";
  whenAnswered(response as never, (over) => () => void (how = over));
  expect(() => (response as { writeHead(): void }).writeHead()).toThrow("Invalid header");
  response.emit("close");
  answeredNow();
  expect(how).toBe("left");
});

test("on a real server too, whoever closes the page", async () => {
  const over = Promise.withResolvers<{ how: string; took: number }>();
  const server = createServer((_request, response) => {
    const began = performance.now();
    whenAnswered(response as never, (how, at) => () => over.resolve({ how, took: at - began }));
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(":ok\n\n");
  }).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const page = new AbortController();
  const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { headers: { accept: "text/event-stream" }, signal: page.signal });
  await answer.body!.getReader().read();
  await Bun.sleep(300);
  page.abort();
  const { how, took } = await over.promise;
  server.closeAllConnections();
  server.close();
  expect(how).toBe("answered");
  expect(took).toBeLessThan(200);
});
