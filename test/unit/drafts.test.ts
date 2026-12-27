/** What is not saved yet, on the server: one draft a person, agents in it, and saves that never undo each other. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { agentAccess, localAccess, personAccess, serviceAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { asCaller } from "../../server/api/caller.ts";
import { board } from "../../server/api/boards.ts";
import { dashboard, saveDashboard } from "../../server/api/dashboards.ts";
import { changeDraft, draftOf, dropDraft, saveDraft, useVersion, versionOf, versionsOf } from "../../server/api/drafts.ts";
import type { Actor } from "../../server/api/http.ts";
import type { Tile } from "../../server/boards/board.ts";
import { config } from "../../server/config.ts";
import { equally, order } from "../../server/boards/sheet.ts";
import { type Doc, type Op, play, type Step } from "../../server/boards/steps.ts";
import { db } from "../../server/state/db.ts";
import { addProject, startAccounts } from "../support/new-server.ts";

const EDITS = new Set(["telemetry:read", "dashboards:write"] as const);
const allowance = { project: "default", environments: null, permissions: EDITS };
const person = (id: string, name: string): Actor => ({ id, name, through: "app", access: personAccess({ userId: id }, [allowance]) });
const [ines, tom] = [person("ines", "Inès Roche"), person("tom", "Tom Vidal")];
const claude: Actor = { id: "g1", name: "Claude", through: "mcp", access: agentAccess({ userId: "ines", grantId: "g1", clientId: "c" }, [allowance], [allowance]) };
const robot: Actor = { id: "t1", name: "Night robot", through: "mcp", access: serviceAccess({ accountId: "a", tokenId: "t1" }, [allowance], allowance) };
const as = <T>(run: () => T) => reading("everything", run);

const tile = (id: string, title = id): Tile => ({ id, title, as: "lines", ask: { from: "requests", measure: "count" } });
const shop = () => as(() => saveDashboard({ title: "Shop", board: { sheet: [{ id: "one", h: 272, node: equally(["a", "b", "c"]) }], tiles: { a: tile("a"), b: tile("b"), c: tile("c") } } }, tom)).id;
let next = 0;
const step = (op: Op, more: Partial<Step> = {}): Step => ({ id: `s${++next}`, at: next, op, ...more });
const put = (id: string, by: Actor, ...steps: Step[]) => as(() => changeDraft({ id, put: steps }, by));
const seen = (id: string, by: Actor) => { const { doc, steps } = as(() => draftOf(id, by))!; return play(JSON.parse(doc) as Doc, steps); };
const titles = (id: string) => { const { sheet, tiles } = as(() => dashboard(id)); return order(sheet).map((one) => tiles[one]!.title); };

// Several people, as on a server.
const { mode } = config;
beforeAll(async () => { await startAccounts(); Object.assign(config, { mode: "server" }); });
afterAll(() => { Object.assign(config, { mode }); });
beforeEach(() => { db.exec("DELETE FROM dashboards; DELETE FROM dashboard_draft"); });

describe("a draft", () => {
  test("is seen by its author alone, until it is saved", () => {
    const id = shop();
    const said = asCaller(ines, undefined, () => changeDraft({ id, put: [step({ do: "set", id: "a", to: { title: "Mine" } })] }, ines));
    expect(said.steps).toHaveLength(1);
    expect(titles(id)).toEqual(["a", "b", "c"]);
    expect(seen(id, tom).doc.tiles.a!.title).toBe("a");
    expect([as(() => board(id, ines)).draft, as(() => board(id, tom)).draft]).toEqual([true, false]);
    expect(as(() => saveDraft({ id, seen: 1 }, ines))).toEqual({ id, version: 2 });
    expect(titles(id)).toEqual(["Mine", "b", "c"]);
    expect(as(() => board(id, ines)).draft).toBe(false);
  });

  test("is written in by the agent of its author, and by one that works for nobody in particular", () => {
    const id = shop();
    const mine = step({ do: "remove", ids: ["b"] });
    put(id, ines, mine);
    put(id, claude, step({ do: "set", id: "a", to: { as: "bars" } }, { agent: "Claude" }));
    put(id, robot, step({ do: "set", id: "c", to: { as: "area" } }, { agent: "Night robot" }));
    const { doc } = seen(id, ines);
    expect([order(doc.sheet), doc.tiles.a!.as, doc.tiles.c!.as]).toEqual([["a", "c"], "bars", "area"]);
    expect(Object.values(seen(id, tom).doc.tiles).map(({ as: look }) => look)).toEqual(["lines", "lines", "area"]);
    // One step changes where it is: that of the robot in the draft of the robot.
    as(() => changeDraft({ id, put: [{ ...mine, undone: true }], gone: [] }, ines));
    expect(order(seen(id, ines).doc.sheet)).toEqual(["a", "b", "c"]);
    as(() => saveDraft({ id, seen: 1 }, ines));
    expect(as(() => versionsOf(id))[0]).toMatchObject({ version: 2, by: "Inès Roche", agents: ["Claude", "Night robot"], changed: 2 });
    expect(as(() => draftOf(id, tom))!.steps).toEqual([]);
  });

  test("saved after somebody else's save stands on it, and undoes nothing", () => {
    const id = shop();
    put(id, ines, step({ do: "set", id: "a", to: { title: "Orders" } }));
    put(id, tom, step({ do: "remove", ids: ["b"] }), step({ do: "set", id: "a", to: { as: "bars" } }));
    as(() => saveDraft({ id, seen: 1 }, tom));
    expect(as(() => draftOf(id, ines))).toMatchObject({ version: 2, since: [{ version: 2, by: "Tom Vidal" }] });
    expect(as(() => saveDraft({ id, seen: 1 }, ines))).toEqual({ id, version: 3 });
    expect(titles(id)).toEqual(["Orders", "c"]);
    expect(as(() => dashboard(id)).tiles.a!.as).toBe("bars");
  });

  test("is not saved while a step has nothing to change any more and its author has not seen it", () => {
    const id = shop();
    const lost = step({ do: "set", id: "b", to: { title: "Gone" } });
    put(id, ines, lost, step({ do: "set", id: "c", to: { title: "Kept" } }));
    as(() => saveDashboard({ id, title: "Shop", board: { sheet: [{ id: "one", h: 272, node: equally(["a", "c"]) }], tiles: { a: tile("a"), c: tile("c") } } }, tom));
    expect(as(() => saveDraft({ id, seen: 1 }, ines))).toEqual({ lost: [lost.id] });
    expect(titles(id)).toEqual(["a", "c"]);
    expect(as(() => saveDraft({ id, seen: 2 }, ines))).toEqual({ id, version: 3 });
    expect(titles(id)).toEqual(["a", "Kept"]);
  });

  test("of a dashboard that nobody saved has a name, and makes it", () => {
    const id = "ssr-engine";
    as(() => changeDraft({ id, name: "SSR engine", put: [step({ do: "add", all: [{ tiles: [tile("x", "First byte")], at: { under: null }, band: "n" }] }, { agent: "Claude" })] }, claude));
    expect(as(() => board(id, ines))).toMatchObject({ title: "SSR engine", version: 0, draft: true });
    expect(() => as(() => board(id, tom))).toThrow("does not exist");
    expect(as(() => saveDraft({ id, seen: 0 }, ines))).toEqual({ id, version: 1 });
    expect(titles(id)).toEqual(["First byte"]);
    expect(() => as(() => changeDraft({ id: "nothing", put: [] }, ines))).toThrow("does not exist");
  });

  test("with SQL is saved only by someone who may write some", () => {
    const id = shop();
    put(id, claude, step({ do: "add", all: [{ tiles: [{ id: "q", title: "By hand", as: "table", sql: "SELECT 42 AS n" }], at: { under: null }, band: "n" }] }, { agent: "Claude" }));
    expect(() => as(() => saveDraft({ id, seen: 1 }, ines))).toThrow("Write SQL on telemetry");
    as(() => dropDraft(id, ines));
    expect(as(() => draftOf(id, ines))!.steps).toEqual([]);
  });

  test("cannot take the place of a dashboard of another project", () => {
    const id = shop();
    db.query("UPDATE dashboards SET project_id = 'warehouse' WHERE id = ?").run(id);
    expect(() => as(() => saveDashboard({ id, title: "Mine", isNew: true }, ines))).toThrow("Another dashboard has this id.");
  });
});

describe("versions", () => {
  test("say who changed what, and one can go back without losing anything", () => {
    const id = shop();
    put(id, ines, step({ do: "remove", ids: ["b"] }), step({ do: "set", id: "a", to: { title: "Orders" } }));
    as(() => saveDraft({ id, seen: 1 }, ines));
    put(id, tom, step({ do: "move", ids: ["c"], at: { beside: ["a"], side: "left" }, band: "n" }));
    as(() => saveDraft({ id, seen: 2 }, tom));
    expect(as(() => versionsOf(id)).map(({ by, added, changed, removed, moved }) => [by, added, changed, removed, moved])).toEqual([["Tom Vidal", 0, 0, 0, true], ["Inès Roche", 0, 1, 1, false], ["Tom Vidal", 3, 0, 0, false]]);
    expect(as(() => versionOf(id, 2)).changes).toEqual([{ id: "a", is: "Changed" }]);
    as(() => useVersion({ id, version: 1 }, tom));
    expect(titles(id)).toEqual(["a", "b", "c"]);
    expect(as(() => versionsOf(id))).toHaveLength(4);
  });
  test("what changes nothing is not one", () => {
    const id = shop();
    const { title, sheet, tiles } = as(() => dashboard(id));
    expect(as(() => saveDashboard({ id, title, board: { sheet, tiles } }, tom)).version).toBe(1);
    expect(as(() => versionsOf(id))).toHaveLength(1);
    expect(localAccess().principal.type).toBe("local");
  });
});

test("someone who edits in another project neither drops nor writes over what an agent drafted here", () => {
  addProject("other");
  const elsewhere = { project: "other", environments: null, permissions: EDITS };
  const eve: Actor = { id: "eve", name: "Eve", through: "app", access: personAccess({ userId: "eve" }, [elsewhere]) };
  const stranger: Actor = { id: "t2", name: "Their robot", through: "mcp", access: serviceAccess({ accountId: "b", tokenId: "t2" }, [elsewhere], elsewhere) };
  const id = shop();
  asCaller(robot, "default", () => changeDraft({ id, put: [step({ do: "title", title: "Better" })] }, robot));
  const kept = () => db.query("SELECT project_id, owner, steps FROM dashboard_draft WHERE dashboard_id = ?").all(id);
  const before = kept();
  expect(before).toHaveLength(1);
  asCaller(eve, "other", () => dropDraft(id, eve));
  expect(() => asCaller(stranger, "other", () => changeDraft({ id, name: "Mine", put: [step({ do: "title", title: "Mine" })] }, stranger))).toThrow("Another dashboard has this id.");
  expect(kept()).toEqual(before);
  asCaller(tom, "default", () => dropDraft(id, tom));
  expect(kept()).toEqual([]);
});
