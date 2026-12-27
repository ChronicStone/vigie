import { expect, test } from "bun:test";
import { inTurn, passwords } from "../../server/auth/passwords.ts";

test("two passwords are read at a time, the others wait, and past a hundred they are told to come back", async () => {
  let [now, most] = [0, 0];
  const go: (() => void)[] = [];
  const one = () => inTurn(async () => {
    most = Math.max(most, ++now);
    await new Promise<void>((done) => go.push(done));
    now--;
  });
  const all = Array.from({ length: 102 }, one);
  await expect(one()).rejects.toThrow("Try again in a few seconds");
  while (go.length) {
    go.shift()!();
    await Bun.sleep(0);
  }
  await Promise.all(all);
  expect([most, now]).toEqual([2, 0]);
});

test("one that fails gives its place back, and a password is still known", async () => {
  for (let i = 0; i < 5; i++) await expect(inTurn(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
  const hash = await passwords.hash("a-long-password-1");
  expect(await Promise.all(["a-long-password-1", "another-password"].map((password) => passwords.verify({ hash, password })))).toEqual([true, false]);
});
