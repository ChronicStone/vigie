import { expect, test } from "bun:test";
import { commentsOf } from "../../server/definitions/comments.ts";

const paid = (code: string, file = "a.ts") => commentsOf(file, code)["events/checkout.paid"];

test("what is above a definition and its fields is read, however they are written", () => {
  const said = { description: "The money is in.", fields: { total: "With tax." } };
  for (const code of [
    `vigie.events("checkout", { /** The money is in. */ paid: event({ /** With tax. */ total: money("EUR") }) })`,
    `const { events } = vigie; events("checkout", { /** The money is in. More below. */ paid: event({ /** With tax. */ total: count() }) })`,
    `const order = { /** With tax. */ total: z.string() } as const; vigie.events("checkout", { /** The money is in. */ paid: event({ ...order }) })`,
    `vigie.events("checkout", {\n /** The money is in. */\n // eslint-disable-next-line\n paid: event({ /** With tax. */ total: count() }) })`,
    `vigie.events("checkout", { /** The money is in.\n * @deprecated no */ paid: event({ /** With tax. */ total: count() }) } satisfies X)`,
  ]) expect(paid(code)).toMatchObject(said);
  expect(paid(`vigie.events("checkout", { /** The {@link Order} is paid. */ paid: event() })`)!.description).toBe("The Order is paid.");
});

test("what it cannot find it leaves out, and never says something else", () => {
  expect(paid(`import { order } from "./order.ts"; vigie.events("checkout", { /** The money is in. */ paid: event({ ...order }) })`)).toEqual({ line: 1, description: "The money is in.", fields: {} });
  expect(paid(`vigie.events("checkout", {\n // TODO ask Bob\n paid: event({ total: count() }) })`)).toEqual({ line: 3, description: undefined, fields: {} });
  expect(paid("const name = `checkout`; vigie.events(name, { /** The money is in. */ paid: event() })")).toBeUndefined();
  expect(commentsOf("a.ts", "vigie.events(")).toEqual({});
});

test("a flow, an alert or a thing has the comment above its statement, and its line", () => {
  const code = `/** Each order, from paid to delivered. */\nexport const order = vigie.flow("order", { steps: {} });\n\n/** Nobody pays. */\nvigie.alert("nobody", { on: order, above: 0 });\nvigie.action("refund", {});`;
  expect(commentsOf("a.ts", code)).toEqual({
    "flows/order": { line: 2, description: "Each order, from paid to delivered.", fields: {} },
    "alerts/nobody": { line: 5, description: "Nobody pays.", fields: {} },
    "actions/refund": { line: 6, description: undefined, fields: {} },
  });
});

test("the names of today have theirs too, and one that a file gives another name", () => {
  const code = `import { defineAlert as watch, defineFlow, defineAction, defineEntity } from "@vigiejs/sdk";
/** Each order, from paid to delivered. */
export const order = defineFlow("order", { steps: {} });
/** Nobody pays. */
watch("nobody", { on: order, above: 0 });
/** Money back. */
defineAction("refund", {});
/** What was bought. */
defineEntity("order", {});
/** Not ours. */
define("other", {});`;
  expect(Object.entries(commentsOf("a.ts", code)).map(([at, { line, description }]) => `${at}:${line} ${description}`)).toEqual(["flows/order:3 Each order, from paid to delivered.", "alerts/nobody:5 Nobody pays.", "actions/refund:7 Money back.", "entities/order:9 What was bought."]);
});

test("a file of React, one with decorators and one that was built are read too", () => {
  expect(paid(`export const x = <T,>(a: T) => <b>{a as string}</b>; vigie.events("checkout", { /** In. */ paid: event() })`, "a.tsx")!.description).toBe("In.");
  expect(paid(`class A { @column() declare id: string } vigie.events("checkout", { /** In. */ paid: event() })`)!.description).toBe("In.");
  expect(paid(`var a = /* @__PURE__ */ vigie.events("checkout", {\n\t/** In. */\n\tpaid: event({}) });`, "dist/index.js")!.description).toBe("In.");
});
