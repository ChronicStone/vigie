import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import { askAgain } from "@web/lib/api.ts";

const after = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A page, whose first answer takes `slow` ms and says what there was when it was asked. */
function page(slow: number) {
  const client = new QueryClient();
  const there = ["Your app"];
  let asked = 0;
  const observer = new QueryObserver(client, { queryKey: ["projects"], retry: false, queryFn: async () => { const known = [...there]; asked += 1; await after(asked === 1 ? slow : 1); return known; } });
  const leave = observer.subscribe(() => {});
  return { client, there, read: () => observer.getCurrentResult(), leave };
}

test("what is made before the page had its first answer is on the page", async () => {
  const { client, there, read, leave } = page(30);
  await after(5);
  there.push("Atelier");
  await askAgain(client);
  expect(read().data).toEqual(["Your app", "Atelier"]);
  await after(40);
  expect(read().data).toEqual(["Your app", "Atelier"]);
  leave();
});

test("a page that has its answer keeps it on screen until the next one", async () => {
  const { client, there, read, leave } = page(1);
  await after(10);
  there.push("Atelier");
  const asking = askAgain(client);
  expect(read().data).toEqual(["Your app"]);
  await asking;
  expect(read().data).toEqual(["Your app", "Atelier"]);
  leave();
});

test("a page that is being opened gets its answer", async () => {
  const client = new QueryClient();
  const opening = client.fetchQuery({ queryKey: ["issue"], retry: false, queryFn: async () => { await after(20); return "the issue"; } });
  await after(5);
  await askAgain(client);
  expect(await opening).toBe("the issue");
});
