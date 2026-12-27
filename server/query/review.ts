import { type BlockJson, type ManifestJson, type Problem, type ScreenName } from "../../sdk/json/index.ts";
import { SCREENS } from "../../sdk/screens.ts";
import { suggest } from "../contract/suggest.ts";
import { type Bounds } from "./bounds.ts";
import { suppose } from "./fill.ts";
import { prepare } from "./prepare.ts";
import { refuse, Refused } from "./refused.ts";
import { rowsOf } from "./rows.ts";

/**
 * Whether everything a manifest names exists and is used for what it is. Its shape was checked before, in `server/contract`.
 * Each definition is prepared exactly as it will be, only not read, so what passes here cannot fail later over a name.
 */
export function review(manifest: ManifestJson): Problem[] {
  const bounds: Bounds = { vocabulary: manifest, environment: "", time: { from: 0, to: 60_000, now: 60_000 }, reads: "everything", sees: { people: "shown", sql: true } };
  const problems: Problem[] = [];
  const check = (at: string, run: () => void) => {
    try {
      run();
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const { problem } = error;
      // A problem inside another definition already says where it is, and is reported once.
      const placed = { ...problem, at: /^(signals|flows)\//.test(problem.at) ? problem.at : [at, problem.at].filter(Boolean).join(".") };
      if (!problems.some((known) => known.at === placed.at && known.says === placed.says)) problems.push(placed);
    }
  };
  const exists = (among: "signals" | "flows" | "actions" | "monitors" | "probes" | "entities" | "dashboards" | "components", id: string) => {
    if (!Object.hasOwn(manifest[among], id)) refuse("", `There is no ${among === "entities" ? "entity" : among.slice(0, -1)} "${id}" here.`, suggest(id, Object.keys(manifest[among])));
  };

  for (const id of Object.keys(manifest.signals)) check(`signals/${id}`, () => void rowsOf({ from: id }, bounds).from());
  for (const id of Object.keys(manifest.flows)) {
    check(`flows/${id}`, () => {
      const rows = rowsOf({ from: id }, bounds);
      rows.column("state", "state");
      rows.from();
    });
  }
  for (const [id, { watch }] of Object.entries(manifest.monitors)) check(`monitors/${id}.watch`, () => void prepare(watch, bounds));
  for (const [id, { runs }] of Object.entries(manifest.schedules)) check(`schedules/${id}.runs`, () => void rowsOf(runs, bounds).from());

  /** `screen`: the built-in screen these blocks are on. `one`: whether it is about one thing, whose values can be asked about. */
  const blocks = (items: readonly BlockJson[], at: string, one: boolean, screen?: ScreenName) => items.forEach((item, i) => block(item, `${at}[${i}]`, one, screen));
  const block = (item: BlockJson, at: string, one: boolean, screen?: ScreenName): void => {
    if ("row" in item) return blocks(item.row, `${at}.row`, one, screen);
    if ("group" in item) return blocks(item.items, `${at}.items`, one, screen);
    if ("ask" in item) {
      check(`${at}.ask`, () => void prepare(one ? suppose(item.ask) : item.ask, bounds));
      return blocks(item.each ?? [], `${at}.each`, true);
    }
    if ("events" in item) return check(`${at}.events`, () => void rowsOf(one ? suppose(item.events) : item.events, bounds).from());
    if ("flow" in item) return check(`${at}.flow`, () => exists("flows", item.flow));
    if ("dashboard" in item) return check(`${at}.dashboard`, () => exists("dashboards", item.dashboard));
    if ("entity" in item) return check(`${at}.entity`, () => exists("entities", item.entity));
    if ("component" in item || "action" in item) {
      const given = "component" in item ? item.props : (item.with ?? {});
      check(`${at}.${"component" in item ? "component" : "action"}`, () => ("component" in item ? exists("components", item.component) : exists("actions", item.action)));
      for (const [name, value] of Object.entries(given)) if ("ask" in value) check(`${at}.${name}`, () => void prepare(one ? suppose(value.ask) : value.ask, bounds));
      return;
    }
    if (!screen || "link" in item || "facts" in item) return;
    const known: readonly string[] = SCREENS[screen];
    for (const name of "built" in item ? [item.built] : item.rest) if (!known.includes(name)) check(at, () => refuse("", `The ${screen} screen has no block "${name}".`, suggest(name, known)));
  };

  for (const [id, { show }] of Object.entries(manifest.dashboards)) blocks(show, `dashboards/${id}.show`, false);
  for (const [name, show] of Object.entries(manifest.screens)) blocks(show, `screens/${name}`, !["home", "sidebar"].includes(name), name as ScreenName);
  for (const [id, { show }] of Object.entries(manifest.entities)) blocks(show ?? [], `entities/${id}.show`, true, "entity");
  for (const [kind, screen] of [["jobs", "run"], ["routes", "request"], ["errors", "issue"]] as const) for (const [name, { show }] of Object.entries(manifest[kind])) blocks(show ?? [], `${kind}/${name}.show`, true, screen);

  manifest.project?.status?.show.forEach(({ from }, i) => check(`project.status.show[${i}].from`, () => ("monitor" in from ? exists("monitors", from.monitor) : exists("probes", from.probe))));
  return problems;
}
