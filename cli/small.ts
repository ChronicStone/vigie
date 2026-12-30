#!/usr/bin/env node
/**
 * `@vigiejs/cli`: the commands for an app, for Node, Bun and Deno, with nothing else to install and no server loaded. What
 * needs one is given, as it was typed, to the server that lies beside this in the package.
 */
import "./node-20.ts";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { bun } from "./bun.ts";
import { client } from "./client.ts";
import { ENDS, Misused } from "./ending.ts";
import { type Command, COMMANDS } from "./help.ts";
import { main, type Run } from "./main.ts";

const SERVER = join(import.meta.dirname, "../server/cli/vigie.js");
const passedOn = (command: string): Run => async (rest) => {
  const { status, error } = spawnSync(bun(), [SERVER, ...(command === "up" ? [] : [command]), ...rest], { stdio: "inherit" });
  if (error) throw error;
  return status ?? ENDS.wrong;
};
const there = (command: string): Run => async () => {
  throw new Misused(`vigie ${command} is part of the server. Where that runs:\n\n  docker compose -f deploy/compose.yml exec vigie vigie ${command}${command === "dev" ? "\n\nTo work on Vigie itself, use its repository." : ""}`);
};

const onTheServer = Object.keys(COMMANDS["On the server"]).filter((name) => !(name in client)) as Command[];
await main(
  { ...Object.fromEntries([...onTheServer, "dev"].map((name) => [name, there(name)])), up: passedOn("up"), seed: passedOn("seed"), upgrade: passedOn("upgrade"), replay: passedOn("replay"), ...client, deploy: (rest) => (rest.some((each) => /^--definitions\b/.test(each)) ? passedOn("deploy")(rest) : client.deploy(rest)) } as Partial<Record<Command, Run>>,
  process.argv.slice(2),
  ["up", "seed", "upgrade", ...(Object.keys(client) as Command[])],
);
