/** The shop that `vigie --seed` shows is also the example everybody copies: nothing in it may be wrong. */
import { expect, test } from "bun:test";
import { demoCode, demoFiles } from "../../cli/demo-shop.ts";
import { check } from "../../server/contract/check.ts";
import { load } from "../../server/definitions/load.ts";
import { understood } from "../../server/definitions/understood.ts";
import { review } from "../../server/query/index.ts";
import { frameLocation, localFile } from "../../server/lib/source.ts";
import { STORIES } from "../../server/seed-history.ts";

test("the definitions of the demo shop have no mistake, and its past is about alerts it has", async () => {
  const { app, problems } = await load("demo/shop/vigie");
  expect(problems).toEqual([]);
  const checked = check.app(JSON.parse(JSON.stringify({ ...app, components: {} })));
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  expect(review(understood(checked.value))).toEqual([]);
  expect(STORIES.filter(({ rule }) => !rule).map(({ id }) => id).filter((id) => !(id in app.alerts))).toEqual([]);
});

test("a column that shows an amount is written in its currency, on a thing and on a job", async () => {
  const { app } = await load("demo/shop/vigie");
  expect(understood(app).entities.order?.facts?.Total).toEqual({ kind: "money", attribute: "total", currency: "EUR" });
  const sums = { label: "Sums", fields: { sum: { kind: "ms" } }, columns: { Took: { ref: "sum" }, Who: { ref: "user.id" } } } as const;
  expect(understood({ ...app, jobs: { sums } }).jobs.sums?.columns).toEqual({ Took: { kind: "duration", attribute: "sum" }, Who: { ref: "user.id" } });
});

test("each error of the shop finds the line that broke in its code", async () => {
  const { code } = await demoFiles(() => "");
  const lineAt = async (frame: string) => {
    const at = frameLocation(`    at ${frame}`)!;
    return (await localFile(code, at.path))?.split("\n")[at.line - 1]?.trim();
  };
  const seeds = await Promise.all(["seed.ts", "seed-pages.ts"].map((file) => Bun.file(`server/${file}`).text()));
  const written = seeds.flatMap((text) => [...text.matchAll(/(?:(?:\\n|") {4}at |thrownAt: ")(\w[\w.]* \([^)]+\.tsx?:\d+:\d+\))/g)].map(([, frame]) => frame!));
  expect(written).toContain("Payment.charge (app/modules/checkout/payment.ts:51:11)");
  const first = ["Payment.charge", "Templates.fill", "CartBadge", "Price", "Reviews"].map((name) => written.find((frame) => frame.startsWith(`${name} (`)) ?? name);
  const made = ["parcelo", "tallio", "paynest", "receipts"].map((name) => `${name}Client.request (app/modules/${name}/services/${name}.client.ts:92:13)`);
  for (const frame of [...first, ...made, "lineTotal (src/cart/line_total.ts:12:31)"]) expect([frame, await lineAt(frame)]).toEqual([frame, expect.stringMatching(/throw|return/)]);
});

test("the demo says where its code is, unless somebody said where theirs is", async () => {
  expect(await demoCode(() => "", {})).toEqual({ VIGIE_SOURCE_DIR: expect.stringMatching(/demo\/shop$/), VIGIE_SOURCE_PROJECT: "default" });
  expect(await demoCode(() => "", { VIGIE_SOURCE_DIR: "/srv/app" })).toEqual({});
  expect(await demoCode(() => "", { VIGIE_SOURCE_REPO: "acme/shop" })).toEqual({});
});
