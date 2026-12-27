import { expect, test } from "bun:test";
import { follow } from "../../cli/commands/definitions.ts";
import { definitionsOf, EDITING, keep, versionsOf } from "../../server/definitions/store.ts";

/** `vigie apply --watch`: a file is saved, and the open page follows. */

const NOTHING = { format: 1, signals: {}, flows: {}, entities: {}, probes: {}, dashboards: {}, monitors: {}, schedules: {}, actions: {}, jobs: {}, routes: {}, errors: {}, screens: {}, components: {} } as const;
const save = (by: string, note: string, title: string) => keep("saved-often", { manifest: { ...NOTHING, dashboards: { sales: { title, show: [] } } }, places: {}, by, note });

test("the saves of one person in a row are one version, and each of them is live", () => {
  save("Inès", "Watch payments", "Sales");
  save("Inès", EDITING, "Sale");
  save("Inès", EDITING, "Sales of the day");
  expect(definitionsOf("saved-often").manifest.dashboards.sales?.title).toBe("Sales of the day");
  expect(versionsOf("saved-often").map(({ note }) => note)).toEqual([EDITING, "Watch payments"]);
  save("Marc", EDITING, "Turnover");
  save("Marc", "Turnover, not sales", "Turnover");
  expect(versionsOf("saved-often").map(({ by, note }) => `${by}: ${note}`)).toEqual(["Marc: Turnover, not sales", `Marc: ${EDITING}`, `Inès: ${EDITING}`, "Inès: Watch payments"]);
});

test("a Vigie that others use is never changed by a save", async () => {
  await expect(follow(undefined, { url: "https://vigie.example.com" })).rejects.toThrow("for the Vigie on your own machine");
});
