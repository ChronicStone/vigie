/** What is done once a request is answered. */
import { EventEmitter } from "node:events";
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
