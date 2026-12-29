import { expect, test } from "bun:test";
import { askOnce } from "../../web/src/lib/api.ts";

let made = 0;
/** Answers when it is told to. Each has an address of its own, as in the app. */
function slow() {
  const sent: { data: unknown; answer: (with_: string) => void; fail: (why: Error) => void }[] = [];
  return { sent, fn: Object.assign(({ data }: { data: { title: string } }) => new Promise<string>((answer, fail) => sent.push({ data, answer, fail })), { url: `/${++made}` }) };
}

test("the same ask, again before its answer, is sent once and both have the answer", async () => {
  const { sent, fn } = slow();
  const both = [askOnce(fn, { title: "Orders" }), askOnce(fn, { title: "Orders" })];
  expect(sent.length).toBe(1);
  sent[0]!.answer("made");
  expect(await Promise.all(both)).toEqual(["made", "made"]);
});

test("another ask is not held back, and neither is the same one after its answer or its failure", async () => {
  const { sent, fn } = slow();
  const [orders, parcels] = [askOnce(fn, { title: "Orders" }), askOnce(fn, { title: "Parcels" })];
  expect(sent.map(({ data }) => data)).toEqual([{ title: "Orders" }, { title: "Parcels" }]);
  sent[0]!.fail(new Error("No"));
  expect(await orders.catch(({ message }: Error) => message)).toBe("No");
  void askOnce(fn, { title: "Orders" });
  expect(sent.length).toBe(3);
  sent[1]!.answer("made");
  expect(await parcels).toBe("made");
});

test("off, on and off again before the first answer are three asks, and the last one is sent", () => {
  const { sent, fn } = slow();
  for (const title of ["off", "on", "off"]) void askOnce(fn, { title });
  expect(sent.map(({ data }) => data)).toEqual([{ title: "off" }, { title: "on" }, { title: "off" }]);
});

test("an earlier answer leaves the later ask on its way", async () => {
  const { sent, fn } = slow();
  const first = askOnce(fn, { title: "off" });
  void askOnce(fn, { title: "on" });
  sent[0]!.answer("done");
  await first;
  void askOnce(fn, { title: "on" });
  expect(sent.length).toBe(2);
});
