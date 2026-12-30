import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settingsOf } from "../src/plugin/settings.ts";

const folder = mkdtempSync(join(tmpdir(), "vigie-settings-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test("pages that Vite reads in a folder of a server have the name of that server", () => {
  mkdirSync(join(folder, "shop/pages/admin"), { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "company" }));
  writeFileSync(join(folder, "shop/package.json"), JSON.stringify({ name: "@company/shop", version: "1.4.0" }));
  const of = (root: string) => settingsOf({}, { APP_VERSION: "2" }, { root: join(folder, root), mode: "production" }).service;
  expect([of("shop"), of("shop/pages"), of("shop/pages/admin")]).toEqual(["shop", "shop", "shop"]);
});
