import { expect } from "bun:test";
import * as sdk from "../../sdk/index.ts";
import { type AppJson } from "../../sdk/json/index.ts";
import { check } from "../../server/contract/check.ts";
import { defined } from "./defined.ts";

/** Runs a file as an app would, and gives back what it defines. */
export function readCode(code: string): AppJson {
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code).replace(/import\s*{([^}]*)}\s*from "@vigiejs\/sdk";/, "const {$1} = sdk;").replace(/^export /gm, "");
  const { app, problems } = defined(() => void new Function("sdk", js)(sdk));
  expect(problems).toEqual([]);
  const checked = check.app(JSON.parse(JSON.stringify(app)));
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  return checked.value;
}
