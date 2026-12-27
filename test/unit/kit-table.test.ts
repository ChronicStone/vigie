import { expect, test } from "bun:test";
import { fitting } from "../../web/src/kit/table.tsx";

const columns = [
  { id: "run", meta: { width: "minmax(0, 1fr)" } },
  { id: "queue", meta: { width: "minmax(190px, 1fr)", phone: false as const } },
  { id: "customer", meta: { width: "minmax(170px, 1fr)", phone: false as const } },
  { id: "took", meta: { width: "80px", phone: "60px" } },
];
const names = (room: number) => fitting(columns, room).shown.map((one) => one.id);

test("beside a rail, a list drops the columns a phone does without, one by one, the last first", () => {
  expect(names(0)).toEqual(["run", "queue", "customer", "took"]);
  expect(names(536)).toEqual(["run", "queue", "customer", "took"]);
  expect(names(535)).toEqual(["run", "queue", "took"]);
  expect(names(365)).toEqual(["run", "took"]);
  expect(fitting(columns, 180).tight).toBe(false);
  expect(fitting(columns, 170)).toEqual({ shown: [columns[0]!, columns[3]!], tight: true });
});
