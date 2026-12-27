import { type AlertRule } from "../../sdk/v1.ts";
import { readable } from "../state/readable.ts";
import { alertAsCode, fileOf, isWritten, type Stays, type Written } from "./as-code.ts";

export type Exported = { code: string; groups: { title: string; ids: string[] }[]; stays: Stays[] };

/** The alerts people made on the pages of this project, as a file of definitions. Applied under the same ids, each takes the place of the one on its page. A dashboard is made and kept on its page. */
export function madeOnPages(): Exported {
  const stays: Stays[] = [];
  const keep = (all: readonly (Written | Stays)[]) => all.filter((one): one is Written => isWritten(one) || !stays.push(one));
  const alerts = readable().query<{ id: string; name: string; rule: string }, []>("SELECT id, name, rule FROM alerts WHERE managed_in = 'app' ORDER BY id").all();
  // The alert of an address that is in code already is no address of its own.
  const inCode = new Set(readable().query<{ id: string }, []>("SELECT id FROM monitors WHERE managed_in = 'code'").all().map(({ id }) => id));
  const rules = alerts.map((alert) => ({ ...alert, rule: JSON.parse(alert.rule) as AlertRule })).filter(({ rule: { when } }) => when.source !== "address" || !inCode.has(when.monitor ?? ""));
  const written = rules.map((alert) => { const one = alertAsCode(alert); return isWritten(one) ? one : { ...one, id: alert.name }; });
  const isProbe = (one: Written) => one.uses.includes("address");
  const groups = [
    { title: "Addresses that are checked", all: keep(written).filter(isProbe) },
    { title: "Alerts", all: written.filter(isWritten).filter((one) => !isProbe(one)) },
  ].filter(({ all }) => all.length);
  return { code: groups.length ? fileOf(groups, '// Written by "vigie export", from what was made on the pages of Vigie.') : "", groups: groups.map(({ title, all }) => ({ title, ids: all.map(({ id }) => id) })), stays };
}
