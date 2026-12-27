/** The lines that define a process, and those of each of its steps, whether a job is named or pointed at. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, test } from "bun:test";
import { config } from "../../server/config.ts";
import { codeOf, definitionIn } from "../../server/api/process-board.ts";
import { linesOf } from "../../server/api/thing-file.ts";

const text = `import { vigie, job } from "@vigiejs/sdk";

export const other = vigie.flow('orders-old', { follow: order, steps: { a: { on: A }, b: { on: B } } });
export const orders = vigie.flow("orders", {
  follow: order,
  steps: {
    paid: TakePayment,
    label: {
      on: ShipParcel,
      within: "15m",
    },
    mail: { on: job("receipts.email"), label: "E-mail" },
    survey: { on: AskForReview },
  },
});
export default defineProcess({
  id: "returns",
  steps: [
    step.task("refund", {
      label: "Refunded",
    }),
    step.task("restock", { label: "Back on the shelf" }),
  ],
});
`;
const file = { path: "vigie/orders.ts", text };

test("a flow and a process are found by their id, from their first line to their last", () => {
  expect(definitionIn(file, "orders-old")).toEqual({ path: "vigie/orders.ts", from: 3, lines: [text.split("\n")[2]!] });
  const orders = definitionIn(file, "orders")!;
  expect([orders.from, orders.lines.length, orders.lines.at(-1)]).toEqual([4, 12, "});"]);
  expect(definitionIn(file, "returns")).toMatchObject({ from: 16 });
  expect(definitionIn(file, "order")).toBeNull();
});

test("a step is found by its job, by the class of its job, or by its own name", () => {
  const orders = definitionIn(file, "orders");
  expect(linesOf(orders, "receipts.email", "E-mail")).toEqual({ path: "vigie/orders.ts", from: 12, text: 'mail: { on: job("receipts.email"), label: "E-mail" },' });
  expect(linesOf(orders, "TakePayment", "Paid")?.from).toBe(7);
  // A class whose job has a name of its own.
  expect(linesOf(orders, "parcelo.ship", "Label")).toEqual({ path: "vigie/orders.ts", from: 8, text: 'label: {\n  on: ShipParcel,\n  within: "15m",\n},' });
  expect(linesOf(orders, "unheard", "Unheard")).toBeNull();
  const returns = definitionIn(file, "returns");
  expect(linesOf(returns, "refund", "Refunded")?.text).toBe('step.task("refund", {\n  label: "Refunded",\n}),');
  expect(linesOf(returns, "restock", "Back on the shelf")?.text).toBe('step.task("restock", { label: "Back on the shelf" }),');
});

test("the place of a flow never leads out of the folder or the repository it is in", async () => {
  const folder = mkdtempSync(join(tmpdir(), "vigie-place-"));
  const secret = join(folder, "secret.ts");
  writeFileSync(secret, 'export const keys = {\n  id: "orders",\n  token: "not for reading",\n};\n');
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(async (url: unknown) => { asked.push(String(url)); return new Response(null, { status: 404 }); }, { preconnect: () => {} }) as typeof fetch;
  try {
    expect(await codeOf({ id: "orders", file: relative(config.definitionsDir, secret) }, "PRD")).toBeNull();
    expect(await codeOf({ id: "orders", file: "../../../someone/else/contents/vigie/orders.ts:3" }, "PRD")).toBeNull();
    expect(asked).toEqual([]);
  } finally {
    globalThis.fetch = realFetch;
    rmSync(folder, { recursive: true });
  }
});
