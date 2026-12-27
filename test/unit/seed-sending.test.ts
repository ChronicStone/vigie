import { expect, test } from "bun:test";
import { seedSending } from "../../server/seed-sending.ts";
import { db } from "../../server/state/db.ts";

const count = (table: string) => db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n;

test("the demo can be filled again after its markers were emptied", () => {
  db.run("DELETE FROM markers");
  db.run("DELETE FROM heartbeats");
  seedSending("DEV", Date.now());
  const [markers, heartbeats] = [count("markers"), count("heartbeats")];
  expect(markers).toBeGreaterThan(0);
  expect(heartbeats).toBeGreaterThan(0);

  db.run("DELETE FROM markers");
  seedSending("DEV", Date.now());
  expect([count("markers"), count("heartbeats")]).toEqual([markers, heartbeats]);
});
