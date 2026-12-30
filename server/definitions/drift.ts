import { RELEASED } from "../../sdk/paths.ts";
import { config } from "../config.ts";
import { registry } from "../extensions/index.ts";
import { visit } from "../access/door.ts";
import { HttpError, route } from "../api/http.ts";
import { projectHere } from "../api/place.ts";
import { audit } from "../state/audit.ts";
import { projectSetting, saveProjectSetting } from "../state/project-settings.ts";
import { differing, type Marks, marksOf } from "./files.ts";

type Pushed = { files: Marks; commit: string; at: number };
type State = { running: Marks; onDisk: Marks; broken: readonly { file: string; error?: string }[]; pushed?: Pushed };

const names = (files: readonly string[]) => (files.length > 4 ? `${files.slice(0, 4).join(", ")} and ${files.length - 4} more` : files.join(", "));

/**
 * Whether the definitions that run are the ones that were written. A fix to an alert once sat unused for a month because nothing
 * said so. One sentence per reason, or none when they are the same.
 */
export function oldRules({ running, onDisk, broken, pushed }: State): string[] {
  const waiting = differing(running, onDisk);
  const behind = pushed ? differing(running, pushed.files) : [];
  return [
    ...broken.map(({ file, error }) => `${file} did not load, so nothing in it runs${error ? `: ${error}` : "."}`),
    ...(waiting.length ? [`Vigie runs older definitions than those on its disk: ${names(waiting)}. Reload them in Settings.`] : []),
    ...(!waiting.length && behind.length ? [`Vigie runs other definitions than those pushed at ${new Date(pushed!.at).toISOString().slice(0, 16)}Z${pushed!.commit && ` (${pushed!.commit.slice(0, 7)})`}: ${names(behind)}. The server needs the new files.`] : []),
  ];
}

const pushedTo = (project: string): Pushed | undefined => {
  const said = projectSetting(project, "definitions.pushed");
  return said ? (JSON.parse(said) as Pushed) : undefined;
};

/** Nothing before the first load: a server that starts has no rules yet, which is not the same as old ones. */
export const rulesNow = (project: string): string[] =>
  registry.version === 0 ? [] : oldRules({ running: registry.files, onDisk: marksOf(config.definitionsDir), broken: registry.loaded.filter(({ ok }) => !ok), pushed: pushedTo(project) });

/** CI says which definitions it just pushed, and reads whether they are the ones that run. */
route("POST", RELEASED.pushed, "releases:write", async ({ request, actor }) => {
  const { files, commit } = (await request.json()) as { files?: Marks; commit?: string };
  if (!files || typeof files !== "object" || !Object.entries(files).every(([, mark]) => typeof mark === "string")) throw new HttpError(400, "files must hold one mark per definition file.");
  const project = visit(actor.access, "releases:write", projectHere());
  saveProjectSetting(project, "definitions.pushed", JSON.stringify({ files, commit: String(commit ?? ""), at: Date.now() } satisfies Pushed));
  audit(actor, "Said which definitions were pushed", { target: { type: "definitions", id: String(commit ?? ""), name: names(Object.keys(files)) }, permission: "releases:write", at: { project } });
  return { ok: true, notes: rulesNow(project) };
});
