/** The commands for whoever has an app. They speak to a Vigie over the network, and nothing of the server is in them: `@vigiejs/cli` holds these alone. */
import { resolve } from "node:path";
import { localDataFolder } from "../server/data-folder.ts";
import { type MarksOf } from "./commands/deploy.ts";
import { type Vigie } from "./commands/ask.ts";
import { Away, ENDS, Misused } from "./ending.ts";
import { type Command, type Given, given } from "./help.ts";
import { type Run } from "./main.ts";
import { bad, dim, ok, told, VIGIE } from "./say.ts";

const loginsFile = () => resolve(localDataFolder(), "logins.json");
const addressOf = (url = process.env.VIGIE_URL) => (url && URL.canParse(url) ? new URL(url).origin : undefined);
/** A token given by hand wins. Without one, the sign-in that `vigie login` made for this address. */
async function signedIn<T extends { url?: string; token?: string }>(given: T, variable: "VIGIE_TOKEN" | "VIGIE_DEPLOY_TOKEN" = "VIGIE_TOKEN"): Promise<T> {
  const vigie = addressOf(given.url);
  if (given.token || process.env[variable] || !vigie) return given;
  return { ...given, token: await (await import("./commands/login.ts")).tokenFor(loginsFile(), vigie) };
}
/** Whom a CI speaks to. One whose sign-in could not be renewed because it is away is known all the same: what is for it goes in the receipt. */
async function vigieFor(given: { url?: string; token?: string }): Promise<Vigie> {
  const { vigieFrom } = await import("./commands/ask.ts");
  try {
    return vigieFrom(await signedIn(given, "VIGIE_DEPLOY_TOKEN"));
  } catch (error) {
    if (!(error instanceof Away)) throw error;
    return { ...vigieFrom({ ...given, token: "-" }), token: "", away: error };
  }
}
/** Reads what was typed, then runs. */
const typed = <C extends Command>(command: C, run: (typed: { values: Given<C>; positionals: string[] }) => ReturnType<Run>): Run => (rest) => run(given(command, rest));

/** The one line of a CI: declares the release, applies `vigie.ts`, sends the source maps. */
export function deploying(marksOf?: MarksOf) {
  return typed("deploy", async ({ values: { url, token, receipt, ...release } }) => {
    const vigie = await vigieFor({ url, token });
    return receipt ? (await import("./commands/receipt.ts")).sendAgain(vigie, receipt) : (await import("./commands/deploy.ts")).deploy(vigie, process.cwd(), release, marksOf);
  });
}

export const client = {
  /** Definitions in an app's own code: what is wrong in them, what would change, and what they say on real data. */
  check: typed("check", async ({ values, positionals: [path] }) => (await import("./commands/definitions.ts")).check(path, await signedIn(values))),
  apply: typed("apply", async ({ values: { restore, versions, watch, forget, ...asked }, positionals: [path] }) => {
    const where = await signedIn(asked);
    const commands = await import("./commands/definitions.ts");
    if (watch) return commands.follow(path, where);
    return versions ? commands.versions(where) : restore ? commands.restore(restore, where) : forget ? commands.forget(forget, where) : commands.apply(path, where);
  }),
  /** What was made on the pages, as definitions. */
  types: typed("types", async ({ values, positionals }) => {
    const { find, usualIn } = await import("./commands/definitions.ts");
    // Somebody may want the names before they write their first definition.
    const path = positionals[0] || usualIn(".").length ? find(positionals[0])[0] : undefined;
    return (await import("./commands/types.ts")).types(path, await signedIn(values));
  }),
  export: typed("export", async ({ values }) => (await import("./commands/definitions.ts")).exported(await signedIn(values))),
  deploy: deploying(),
  /** Connects the app of this folder, or all those of a monorepo. */
  init: typed("init", async ({ values }) => (await import("./commands/init.ts")).init(process.cwd(), values)),
  /** The packages of an app. What runs on a server is updated there. */
  update: typed("update", async ({ values, positionals: [version] }) => {
    const { url, token } = await signedIn({ ...values, url: addressOf(values.url) });
    return (await import("./commands/update.ts")).update(process.cwd(), { version, check: values.check, url, token: token ?? process.env.VIGIE_TOKEN });
  }),
  /** Marks a moment on every chart: vigie mark "Spring sale" --kind campaign. After --, a command: the marker lasts as long as it runs. */
  async mark(rest) {
    const cut = rest.indexOf("--");
    const { values: { url, token, strict, ...about }, positionals } = given("mark", cut < 0 ? rest : rest.slice(0, cut));
    const { mark, markAround } = await import("./commands/mark.ts");
    const title = positionals.join(" ");
    if (!title) throw new Misused('Say what happened: vigie mark "Orders moved to the new table" --kind migration');
    const command = cut < 0 ? [] : rest.slice(cut + 1);
    const wanted = { title, ...about };
    const { id, code } = command.length
      ? await markAround((await import("./commands/ask.ts")).vigieFrom({ url, token: "-" }).url, () => vigieFor({ url, token }), wanted, command)
      : await mark(await vigieFor({ url, token }), wanted, { strict });
    if (id) ok(`Marked ${title}`);
    return code;
  },
  /** Lets errors from a browser app show your files and lines: vigie sourcemaps dist --delete-maps */
  sourcemaps: typed("sourcemaps", async ({ values: { strict, "delete-maps": deleteMaps, ...where }, positionals: [folder] }) => {
    if (!folder) throw new Misused("Say where the build is: vigie sourcemaps dist");
    const { senderTo } = await import("./commands/receipt.ts");
    const sender = senderTo(await vigieFor(where), { strict });
    const { sent, without, left } = await (await import("./commands/sourcemaps.ts")).sendSourceMaps(sender, resolve(folder), { deleteMaps });
    told({ sent: sent.length, without, left });
    if (sent.length) ok(`Sent ${sent.length} source map${sent.length === 1 ? "" : "s"}${without ? `. ${without} file${without === 1 ? " has" : "s have"} none` : ""}`);
    const code = sender.end();
    // Whatever else went well, a map that would be published stops the build.
    return left.length ? ENDS.away : code;
  }),
  /** One build in two places: what is not said stays as the build wrote it. */
  pages: typed("pages", async ({ values, positionals: [folder] }) => (await import("./commands/pages.ts")).pages(folder, values)),
  /** The token can come from VIGIE_TOKEN: a flag stays in the shell's history. */
  connect: typed("connect", async ({ values }) => {
    const { checkConnection, endOf } = await import("./commands/connect.ts");
    const { token } = await signedIn(values);
    const found = await checkConnection({ url: values.url ?? process.env.VIGIE_URL ?? "", token: token ?? process.env.VIGIE_TOKEN });
    told({ checks: found });
    for (const { good, says, fix } of found) {
      (good ? ok : bad)(says);
      if (fix) console.log(`  ${dim(fix)}`);
    }
    return endOf(found);
  }),
  /** Opens the browser. The commands on this machine then act for whoever said yes there, with the rights they gave. */
  login: typed("login", async ({ values }) => {
    const vigie = addressOf(values.url);
    if (!vigie) throw new Misused(`Say where Vigie is: ${VIGIE} login --url https://vigie.example.com`);
    const { login } = await import("./commands/login.ts");
    const says = (address: string) => console.log(`Say yes in the browser on this machine. If it did not open:\n\n  ${address}\n`);
    const needed = await login(loginsFile(), vigie, { says, ...(values["no-browser"] && { open: () => {} }) });
    told({ url: vigie, signedIn: needed });
    ok(needed ? `Signed in to ${vigie}` : `${vigie} runs on one machine and asks nobody to sign in`);
  }),
  logout: typed("logout", async ({ values }) => {
    const vigie = addressOf(values.url);
    if (!vigie) throw new Misused("Say where: vigie logout --url https://vigie.example.com");
    const { logout } = await import("./commands/login.ts");
    ok((await logout(loginsFile(), vigie)) ? `Signed out of ${vigie}` : `You were not signed in to ${vigie}`);
  }),
  token: typed("token", async ({ values }) => (await import("./commands/token.ts")).token(values)),
  doctor: typed("doctor", async ({ values }) => {
    const { token } = await signedIn(values);
    return (await import("./commands/doctor.ts")).doctor(process.cwd(), { url: values.url, token: token ?? process.env.VIGIE_TOKEN });
  }),
} satisfies Partial<Record<Command, Run>>;
