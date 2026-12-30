import { type AppJson, type MeaningJson, type Problem } from "../../sdk/json/index.ts";
import { suggest } from "../contract/suggest.ts";
import { checkAddress, checkMonitorUrl } from "../lib/checked-url.ts";
import { HttpError } from "../lib/http-error.ts";
import { type Bounds, review } from "../query/index.ts";
import { withItsMetric } from "../query/metric-names.ts";
import { prepare } from "../query/prepare.ts";
import { Refused } from "../query/refused.ts";
import { rowsOf } from "../query/rows.ts";
import { placed, understood } from "./understood.ts";
import { askOf, groupsGoSilent } from "./watching.ts";

/** Whether all that an app names exists and is used for what it is. Its shape was checked before. */
export function reviewed(app: AppJson): Problem[] {
  const manifest = understood(app);
  const bounds: Bounds = { vocabulary: manifest, environment: "", time: { from: 0, to: 60_000, now: 60_000 }, reads: "everything", sees: { people: "shown", sql: true } };
  const problems = review(manifest).map((problem) => ({ ...problem, at: placed(problem.at) }));
  const check = (at: string, run: () => void) => {
    try {
      run();
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const place = placed(error.problem.at);
      const said = { ...error.problem, at: /^\w+\//.test(place) ? place : `${at}${place ? `.${place}` : ""}` };
      if (!problems.some((known) => known.at === said.at && known.says === said.says)) problems.push(said);
    }
  };
  for (const id of Object.keys(app.flows)) check(`flows/${id}`, () => { const rows = rowsOf({ from: `flow:${id}` }, bounds); rows.column(typeof app.flows[id]!.follow === "string" ? "reached" : "state", ""); rows.from(); });
  // Reviewed checks shape and cloud metadata; private-network rights are checked per actor in apply/plan.
  for (const [id, { on: { key } }] of Object.entries(app.alerts)) if (key.startsWith("address:")) { try { checkMonitorUrl(key.slice("address:".length), true); } catch (error) { problems.push({ at: `alerts/${id}.on`, says: error instanceof HttpError ? error.text : "This is not an address." }); } }
  for (const [env, url] of Object.entries(app.project?.app ?? {})) { try { checkAddress(url, { allowPrivate: true }); } catch (error) { problems.push({ at: `project/app.${env}`, says: error instanceof HttpError ? error.text : "This is not an address." }); } }
  for (const [id, { does }] of Object.entries(app.actions)) if ("post" in does) { try { checkAddress(does.post, { allowPrivate: true }); } catch (error) { problems.push({ at: `actions/${id}.does.post`, says: error instanceof HttpError ? error.text : "This is not an address." }); } }
  for (const [id, alert] of Object.entries(app.alerts)) {
    check(`alerts/${id}`, () => void prepare(askOf(alert), { ...bounds, vocabulary: withItsMetric(manifest, askOf(alert)) }));
    const silent = groupsGoSilent({ isUnder: "below" in alert.when, ask: askOf(alert) });
    if (silent) problems.push({ at: `alerts/${id}.by`, ...silent });
  }
  for (const [id, { follow }] of Object.entries(app.flows)) if (typeof follow === "object" && !Object.hasOwn(app.entities, follow.entity)) problems.push({ at: `flows/${id}.follow`, says: `There is no entity "${follow.entity}" here.`, ...((fix) => (fix ? { fix } : {}))(suggest(follow.entity, Object.keys(app.entities))) });
  // A word for a value that is not one of the choice is never shown.
  const values = (at: string, fields: Readonly<Record<string, MeaningJson>> = {}) => { for (const [name, { values: known, words = {} }] of Object.entries(fields)) for (const word of Object.keys(words)) if (known && !known.map(String).includes(word)) problems.push({ at: `${at}.${name}`, says: `"${word}" is not one of its values.`, ...((fix) => (fix ? { fix } : {}))(suggest(word, known.map(String))) }); };
  for (const section of ["events", "logs", "jobs", "routes"] as const) for (const [id, { fields }] of Object.entries(app[section] ?? {})) values(`${section}/${id}`, fields);
  return problems;
}
