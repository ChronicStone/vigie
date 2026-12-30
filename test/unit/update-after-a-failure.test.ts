/** deploy/update.sh once something went wrong: nothing that somebody did since is ever undone, and a night that changes nothing leaves nothing. */
import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { from, release, server, unpublish } from "../support/made-up-docker.ts";

const compose = await Bun.file(new URL("../../deploy/compose.yml", import.meta.url)).text();

release("2.90.1", { names: ["2", "2.90"] });

test("going back that was cut goes on, and never puts the old data over what was written since", async () => {
  const vigie = server("2.90.1");
  vigie.add("before");
  release("2.90.5", { step: 2, does: "falls", names: ["2", "2.90"] });
  await vigie.cut("back");
  expect([vigie.runs(), vigie.rows()]).toEqual(["2.90.1", ["before"]]);
  vigie.add("since");
  expect(vigie.update("--auto").code).toBe(0);
  expect([vigie.runs(), vigie.rows(), vigie.has(".update/plan")]).toEqual(["2.90.1", ["before", "since"], false]);
  // What the version that fell had written is kept too.
  const aside = readdirSync(join(vigie.data, "backups")).filter((name) => name.startsWith("set-aside-"));
  expect(aside.map((name) => readFileSync(join(vigie.data, "backups", name, "vigie.db"), "utf8"))).toEqual(["step 2\nbefore\n"]);
});

test("when the version before does not answer either, a newer one repairs it, and has its own way back", async () => {
  release("2.88.0");
  release("2.90.5", { step: 2, does: "falls" });
  const vigie = server("2.88.0");
  vigie.add("before");
  await vigie.cut("back", "2.90.5");
  release("2.88.0", { does: "falls" });
  vigie.sh("docker compose stop vigie");
  expect(vigie.update()).toMatchObject({ code: 1, said: expect.stringContaining("2.88.0 does not answer either.") });
  release("2.88.0");
  release("2.90.6", { step: 3, does: "falls" });
  // The copy of 2.90.6 is of a later moment than the one of 2.90.5.
  await Bun.sleep(1_100);
  expect(vigie.update("2.90.6")).toMatchObject({ code: 1, said: expect.stringContaining("Vigie 2.88.0 runs again, with its data. 2.90.6 did not answer.") });
  expect([vigie.runs(), vigie.rows(), readdirSync(join(vigie.data, "backups")).filter((name) => name.startsWith("set-aside-")).length]).toEqual(["2.88.0", ["before"], 2]);
});

test("a version that keeps falling is replaced by the one that repairs it, with a backup and a way back", () => {
  release("2.90.3");
  const vigie = server("2.90.3");
  vigie.add("before");
  vigie.sh("docker compose stop vigie");
  release("2.90.3", { does: "falls" });
  vigie.install();
  // As Docker says it of one that it starts again and again.
  expect([vigie.runs(), vigie.sh("docker inspect -f '{{.State.Running}}' box").said]).toEqual([null, "true"]);
  release("2.90.4");
  const { code, said } = vigie.update("2.90.4");
  expect([code, said.includes("Vigie 2.90.4 runs.")]).toEqual([0, true]);
  expect([vigie.runs(), vigie.rows(), vigie.backups().length]).toEqual(["2.90.4", ["before"], 1]);
});

test("an update that was cut long ago puts nothing aside unless somebody says so", async () => {
  release("2.90.5", { step: 2 });
  const vigie = server("2.90.1");
  await vigie.cut("go", "2.90.5");
  // The machine came back, Vigie with it, and people worked in it. Then it fell.
  vigie.add("since");
  vigie.write(".update/before/at", String(Number(vigie.read(".update/before/at")) - 3_600));
  vigie.sh("docker compose stop vigie");
  release("2.90.5", { step: 2, does: "falls" });
  for (const args of ["--auto", "back"]) expect(vigie.update(args).code).toBe(1);
  expect([vigie.rows(), vigie.read("update.log").includes("To do it: deploy/update.sh back --older-data")]).toEqual([["since"], true]);
  expect(vigie.update("back --older-data").code).toBe(0);
  expect([vigie.runs(), vigie.rows()]).toEqual(["2.90.1", []]);
});

test("going back that was cut before Vigie stopped changes nothing later, unless somebody says so", async () => {
  release("2.90.5", { step: 2, names: ["2", "2.90"] });
  const vigie = server("2.90.1");
  expect(vigie.update("2.90.5").code).toBe(0);
  vigie.write(".update/before/at", String(Number(vigie.read(".update/before/at")) - 3_600));
  await vigie.cut("stop", "back --older-data");
  vigie.add("since");
  // At night, by hand, and as somebody goes back without knowing what it costs.
  expect(vigie.update("--auto").code).toBe(0);
  expect([vigie.runs(), vigie.rows(), vigie.has(".update/plan")]).toEqual(["2.90.5", ["since"], false]);
  expect(vigie.read("update.log")).toContain("Going back to 2.90.1 was cut before it changed anything, and Vigie 2.90.5 still runs.");
  await vigie.cut("stop", "back --older-data");
  expect(vigie.update("back")).toMatchObject({ code: 1, said: expect.stringContaining("To do it: deploy/update.sh back --older-data") });
  expect([vigie.runs(), vigie.rows()]).toEqual(["2.90.5", ["since"]]);
  await vigie.cut("stop", "back --older-data");
  expect(vigie.update("back --older-data").code).toBe(0);
  expect([vigie.runs(), vigie.rows()]).toEqual(["2.90.1", []]);
});

test("a version that cannot be undone and falls is not tried again at night, nor once somebody put another in its place", () => {
  release("2.91.0", { store: 2, does: "falls" });
  release("2.91.1", { store: 2 });
  const vigie = server("2.90.1");
  expect(vigie.update("2.91.0 --no-way-back")).toMatchObject({ code: 1, said: expect.stringContaining("Vigie 2.91.0 does not answer.") });
  vigie.asked();
  expect(vigie.update("--auto").code).toBe(1);
  expect(vigie.asked()).not.toContain("compose up");
  expect(vigie.update("back")).toMatchObject({ code: 1, said: expect.stringContaining("2.91.0 changed ClickHouse, and 2.90.1 cannot read it.") });

  // The next one repairs it.
  const { code, said } = vigie.update("2.91.1");
  expect([code, vigie.runs(), said.includes("Vigie 2.91.1 runs.")]).toEqual([0, "2.91.1", true]);
});

test("a repair by hand, in .env, ends the update that fell", () => {
  release("2.91.0", { store: 2, does: "falls" });
  release("2.91.1", { store: 2 });
  const vigie = server("2.90.1");
  vigie.update("2.91.0 --no-way-back");
  vigie.names("2.91.1");
  vigie.install();
  expect(vigie.update("--auto").code).toBe(0);
  expect([vigie.runs(), vigie.read(".env").includes(`VIGIE_IMAGE=${from}:2.91.1\n`), vigie.has(".update/plan")]).toEqual(["2.91.1", true, false]);
});

test("a change by hand that is committed in git is still a change by hand", () => {
  release("2.90.6", { files: { "compose.yml": `${compose}# of 2.90.6\n` } });
  const vigie = server("2.90.1");
  vigie.write("compose.yml", compose.replace(":4318\"", ":4318\" # on every address"));
  vigie.sh("git init -q . && git add compose.yml && git -c user.name=a -c user.email=a@b.c commit -qm mine");
  expect(vigie.update("2.90.6")).toMatchObject({ code: 1, said: expect.stringContaining("Changed by hand here, and also by 2.90.6: compose.yml.") });
  expect([vigie.runs(), vigie.read("compose.yml").includes("# on every address")]).toEqual(["2.90.1", true]);
});

test("a file that nothing is known of is named, and stays until somebody says so", () => {
  release("2.80.0", { files: null });
  release("2.90.6", { files: { "compose.yml": `${compose}# of 2.90.6\n` } });
  const vigie = server("2.80.0");
  vigie.write("compose.yml", `${compose}# mine\n`);
  expect(vigie.update("2.90.6")).toMatchObject({ code: 1, said: expect.stringContaining("Nothing says whether these are as 2.80.0 brought them: compose.yml.") });
  expect(vigie.read("compose.yml")).toEndWith("# mine\n");
  expect(vigie.update("2.90.6 --new-files").code).toBe(0);
  expect([vigie.read("compose.yml").endsWith("# of 2.90.6\n"), vigie.read(".update/before/files/compose.yml").endsWith("# mine\n")]).toEqual([true, true]);
});

test("at night only patches come, and a minor version when it was asked for once", () => {
  release("2.90.2", { names: ["2.90"] });
  release("2.92.0", { names: ["2", "2.92"] });
  const vigie = server("2.90.1");
  expect(vigie.update("auto on").said).toContain("to the patches of 2.90.");
  expect(vigie.update("--auto").code).toBe(0);
  expect([vigie.runs(), vigie.read("update.log").includes("2.92.0 is out, a new minor version. To go there: deploy/update.sh")]).toEqual(["2.90.2", true]);
  // Settings, Server reads it there.
  expect(readFileSync(join(vigie.data, "newest-version"), "utf8")).toBe("2.92.0");
  expect(vigie.update("auto on --minor").said).toContain("within version 2.");
  expect(vigie.sh("crontab -l").said).toMatch(/update\.sh' --auto --minor # vigie-update-\d+$/);
  expect(vigie.update("auto").said).toStartWith("On, minor versions too.");
  expect(vigie.update("--auto --minor").code).toBe(0);
  expect(vigie.runs()).toBe("2.92.0");
});

test("going back stops nothing before it has the image to go back to", () => {
  release("2.89.0");
  release("2.90.2");
  const vigie = server("2.89.0");
  expect(vigie.update("2.90.2").code).toBe(0);
  vigie.forgetImage("2.89.0");
  unpublish("2.89.0");
  vigie.asked();
  expect(vigie.update("back")).toMatchObject({ code: 1, said: expect.stringContaining("The image of 2.89.0 is no longer here, and cannot be fetched. Nothing was changed.") });
  expect([vigie.runs(), vigie.asked().includes("compose stop"), vigie.has(".update/plan")]).toEqual(["2.90.2", false, false]);
});

test("a night that changes nothing leaves nothing: no backup, and one image at most", () => {
  const vigie = server("2.90.1");
  const byHand = join(vigie.data, "backups/2020-01-01T00-00-00-000Z");
  mkdirSync(byHand, { recursive: true });
  writeFileSync(join(byHand, "auth.db"), "");
  for (const version of ["2.90.7", "2.90.8"]) {
    release(version, { does: "untried", names: ["2", "2.90"] });
    expect(vigie.update("--auto").code).toBe(1);
    expect(vigie.update("--auto").code).toBe(1);
  }
  expect([vigie.backups(), vigie.images()]).toEqual([["2020-01-01T00-00-00-000Z"], ["2.90.1", "2.90.8"]]);
  // Those of the updates that worked: three, and the one made by hand.
  for (const patch of [10, 11, 12, 13]) {
    release(`2.90.${patch}`);
    expect(vigie.update(`2.90.${patch}`).code).toBe(0);
  }
  expect([vigie.backups().length, vigie.backups()[0]]).toEqual([4, "2020-01-01T00-00-00-000Z"]);
  expect(vigie.images()).toEqual(["2.90.12", "2.90.13"]);
});

test("vigie.db under another name goes back too", () => {
  release("2.90.5", { step: 2, does: "falls" });
  const vigie = server("2.90.1", { env: "VIGIE_STATE_DB=/data/kept/state.sqlite\n" });
  vigie.add("before");
  expect(vigie.update("2.90.5")).toMatchObject({ code: 1, said: expect.stringContaining("Vigie 2.90.1 runs again, with its data.") });
  expect([vigie.runs(), vigie.rows()]).toEqual(["2.90.1", ["before"]]);
});
