import { z } from "zod";
import { lasting } from "../../answers/answer.ts";
import { createProductionRule, rules, slos } from "../../api/reliability.ts";
import { createMonitor, deleteMonitor, uptime } from "../../api/uptime.ts";
import { withoutPassword } from "../../state/addresses.ts";
import { checkAddressLive, mayUsePrivateAddress } from "../../lib/checked-url.ts";
import { filled } from "../envelope.ts";
import { iso } from "../period.ts";
import { noSuch } from "../place.ts";
import { scopeIn } from "../search.ts";
import { type Call, type Result, tool } from "../tool.ts";

const nothingAsked = z.strictObject({});
const none = (says: string): Result => ({ data: [], nothing: { because: "none", says } });
const rows = <T>(all: readonly T[], { limit }: Call): Result => ({ data: all.slice(0, limit), more: Math.max(0, all.length - limit), next: "alerts.list has every kind of alert." });
const id = z.string().min(1);
const quoted = (text: string) => `"${text}"`;
const done = (says: string, more: Record<string, unknown> = {}) => ({ data: { says, ...more }, next: "alerts.create, alerts.update and alerts.delete do this for every kind of alert." });
const monitor = (text: string) => uptime().rows.find((each) => each.id === text) ?? noSuch("address", text, uptime().rows.map((each) => each.id));

/** Tools that became one of `alerts.…`. Nobody finds them any more, and whoever was told to call them still can. */
export const BEFORE = [
  tool({
    name: "objectives.list",
    about: "Objectives over 30 days: what is reached, how much may still fail, and how fast that is used up.",
    input: nothingAsked,
    async run(_, call) {
      const all = await slos({ env: call.environment });
      if (!all.length) return none("No objective is defined.");
      return rows(all.map(({ id, name, state, objective, attained, left, burn, daysLeft, total }) => filled({ id, says: name, state, objective: `${objective}%`, reached: total ? `${Math.round(attained * 1000) / 1000}%` : "nothing measured", mayStillFail: `${Math.round(left)}%`, usedUp: `${Math.round(burn * 10) / 10} times too fast`, lasts: daysLeft === null ? undefined : `${Math.round(daysLeft)} days` })), call);
    },
  }),
  tool({
    name: "rules.list",
    about: 'Rules written for the app, such as "at most 20 queries in GET /orders": held, broken or not checked, with an example.',
    input: z.strictObject({ broken: z.boolean().optional().describe("Only the broken ones.") }),
    async run({ broken }, call) {
      const all = await rules(scopeIn(call));
      const found = all.filter(({ state }) => !broken || state === "violated");
      if (!found.length) return none(all.length ? "Every rule holds, or nothing ran that it could be checked on." : "No rule is written for this app.");
      return rows(found.map((rule) => filled({ id: rule.id, says: rule.name, state: { holding: "held", violated: "broken", unchecked: "not checked" }[rule.state], checked: rule.checked, broken: rule.violated || undefined, last: rule.last ? iso(rule.last) : undefined, example: rule.traceId && `trace:${rule.traceId}` })), call);
    },
  }),
  tool({
    name: "monitors.list",
    about: "Addresses checked every minute: up or down, over 30 days, and their last outages.",
    rows: 50,
    input: nothingAsked,
    run(_, call) {
      const { rows: all, outages } = uptime();
      if (!all.length) return none("No address is checked.");
      return { ...rows(all.map((row) => filled({ id: row.id, says: row.name, address: withoutPassword(row.url), state: row.paused ? "paused" : row.running ? row.state : "not checked from here", since: row.since ? iso(row.since) : undefined, why: row.last_error, up: row.uptime30d === null ? undefined : `${Math.round(row.uptime30d * 100) / 100}%`, average: row.avgMs ? lasting(row.avgMs) : undefined, outages: outages.filter(({ monitor_id: of }) => of === row.id).slice(0, 3).map(({ started, ended, error }) => filled({ at: iso(started), lasted: ended ? lasting(ended - started) : "not over", why: error })) })), call) };
    },
  }),
  tool({
    name: "rules.create",
    about: 'Write a rule that is checked on every trace from now on, such as at most 20 queries in GET /orders: {"name": "…", "entry": {"route": "/orders", "method": "GET"}, "atMost": 20}.',
    needs: "alerts:write",
    input: z.strictObject({ name: z.string().min(1), entry: z.strictObject({ route: z.string().optional(), method: z.string().optional(), taskKind: z.string().optional(), any: z.boolean().optional() }), statement: z.string().optional().describe("Count only SQL that has this."), host: z.string().optional().describe("Count calls to this provider."), atMost: z.int().min(0).optional(), exactly: z.int().min(0).optional() }),
    change: ({ name, ...watches }) => ({ says: `Write the rule ${quoted(name)}`, items: [JSON.stringify(watches)] }),
    run: (args, { actor }) => done("Written", { rule: createProductionRule(args, actor).id }),
  }),
  tool({
    name: "monitors.create",
    about: "Check an address every minute.",
    needs: "alerts:write",
    input: z.strictObject({ name: z.string().min(1), url: z.url(), expect: z.int().min(100).max(599).optional().describe("The status it must answer. Default: anything under 400.") }),
    change: ({ name, url }) => ({ says: `Check ${quoted(name)} every minute`, items: [url] }),
    async run(args, { actor }) {
      await checkAddressLive(args.url, { allowPrivate: mayUsePrivateAddress(actor) });
      return done("Made", { monitor: createMonitor(args, actor).id });
    },
  }),
  tool({
    name: "monitors.delete",
    about: "Stop checking an address and forget its history.",
    needs: "alerts:write",
    input: z.strictObject({ id }),
    change: ({ id: which }) => ({ says: `Delete the check of ${quoted(monitor(which).name)}, with its history` }),
    run({ id: which }, { actor }) {
      deleteMonitor(monitor(which).id, actor);
      return done("Deleted");
    },
  }),
];
