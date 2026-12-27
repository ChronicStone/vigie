import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessOfPerson } from "../../server/access/store.ts";
import { type Doer } from "../../server/access/types.ts";
import { upgradeAccess } from "../../server/access/upgrade.ts";
import { describeV1 } from "../../server/access/v1.ts";
import { upgrade } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";
import { openDatabase } from "../../server/state/open.ts";

type Change = (auth: ReturnType<typeof openDatabase>) => void;

/** A server V1 ran, after its upgrade, with the people of `fixtures/v1/about.ts`. `before` changes V1's file first. */
export async function upgradedServer(before: Change = () => {}) {
  const folder = mkdtempSync(join(tmpdir(), "vigie-people-"));
  for (const file of ["vigie.db", "auth.db"]) copyFileSync(join(import.meta.dir, "../fixtures/v1", file), join(folder, file));
  const state = openDatabase(join(folder, "vigie.db"));
  const auth = openDatabase(join(folder, "auth.db"));
  before(auth);
  upgrade(state, VIGIE_MIGRATIONS);
  await upgradeAccess(auth, { identity: async () => {}, describeV1: async () => describeV1(state, { names: ["PRD", "STG"], main: "PRD" }) });
  const idOf = (name: string) => auth.query<{ id: string }, [string]>("SELECT id FROM user WHERE email = ?").get(`${name}@northwind.example`)!.id;
  return {
    auth,
    idOf,
    /** Someone acting, with what they may do at this moment. */
    as: (name: string): Doer => ({ name, access: accessOfPerson(auth, idOf(name)) }),
    /** An account as better-auth makes one. */
    signUp(name: string) {
      auth.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, 0, 0)").run(name, name, `${name}@northwind.example`);
      return name;
    },
    [Symbol.dispose]() {
      state.close();
      auth.close();
      rmSync(folder, { recursive: true });
    },
  };
}
