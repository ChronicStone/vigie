import { z } from "zod";
import { count, lasting } from "../../answers/answer.ts";
import { issueMakeup } from "../../api/grouping.ts";
import { logBlanks, logPatterns } from "../../api/log-page.ts";
import { traceApart } from "../../api/trace-list.ts";
import { filled } from "../envelope.ts";
import { nothing } from "../heard.ts";
import { idFor, idOf } from "../ids.ts";
import { iso } from "../period.ts";
import { checkFields, HOW, scopeIn, searchOf, spoken } from "../search.ts";
import { type Result, tool } from "../tool.ts";

const percent = (share: number) => `${Math.round(share * 100)}%`;
/** Longer than any trace. */
const DAY = 86_400_000;

/** What many events have in common. Each of these reads what the page about it reads. */
export const GROUPS = [
  tool({
    name: "logs.patterns",
    about: "Log lines by shape: how often each came, against the same hours the day before, what is new and which release brought it. With pattern, the values behind its blanks.",
    rows: 30,
    input: z.strictObject({ query: z.string().default("").describe(HOW), pattern: z.string().optional().describe('A shape as this tool gave it: "page <n> of <n>".') }),
    async run({ query: asked, pattern }, call): Promise<Result> {
      const search = searchOf(asked);
      await checkFields(search, call);
      const input = { ...scopeIn(call), q: search.words.join(" "), filters: search.filters };
      const understood = asked ? spoken(search) : undefined;
      if (pattern !== undefined) {
        const { lines, blanks } = await logBlanks({ ...input, pattern });
        if (!lines) return { data: [], understood, nothing: await nothing("logs", call, "lines of this shape") };
        return {
          understood,
          data: { says: `${count(lines, "line")} of this shape`, blanks: blanks.map(({ word, different, values, range }) => filled({ blank: word, different, values: values.slice(0, call.limit).map(({ value, lines: times, p90 }) => filled({ value, lines: times, slowest10pc: p90 === null ? undefined : lasting(p90) })), range })) },
        };
      }
      const { rows, sampled } = await logPatterns(input);
      if (!rows.length) return { data: [], understood, nothing: await nothing("logs", call, "lines that match") };
      return {
        understood,
        data: rows.slice(0, call.limit).map(({ pattern: shape, level, lines, before, since, release }) => filled({ says: shape || "Lines without a message", level, lines, dayBefore: before ?? undefined, newSince: since === null ? undefined : iso(since), newIn: release === null ? undefined : idFor("release", release) })),
        more: Math.max(0, rows.length - call.limit),
        notes: sampled > 1 ? [`One line in ${sampled} was read, so the counts are close and not exact, and rare shapes can be missing.`] : undefined,
      };
    },
  }),
  tool({
    name: "traces.apart",
    about: "What the slow traces have that the others of the same moments do not: a host, a release, a customer, a cause, a value of any field, with the share of both sides.",
    input: z.strictObject({ slowerThan: z.number().positive().describe("In ms. Those over it are compared with those under it."), query: z.string().optional().describe('Only among these: "route:/checkout", "job:parcels.book", "failed".') }),
    async run({ slowerThan, query: q }, call): Promise<Result> {
      const { traces, middle, apart } = await traceApart({ ...scopeIn(call), q, box: { from: call.from, to: call.to, least: slowerThan, most: DAY } });
      if (!traces) return { data: [], nothing: { because: "none", says: `No trace took longer than ${lasting(slowerThan)} here.` } };
      const says = `${count(traces, "trace")} took over ${lasting(slowerThan)}, ${lasting(middle)} in the middle`;
      if (!apart.length) return { data: { says }, notes: ["Nothing sets them apart from the others more than chance would."] };
      return { data: { says, apart: apart.slice(0, call.limit).map(({ field, value, label, said, inside, others }) => ({ says: `${label} ${said}`, field, value, ofThem: percent(inside), ofTheOthers: percent(others) })) } };
    },
  }),
  tool({
    name: "issues.makeup",
    about: "What makes one issue: the different messages of its errors, what people merged into it and what was taken out of it.",
    input: z.strictObject({ id: z.string().min(1) }),
    async run({ id }, call): Promise<Result> {
      const { fp, says, total, merged, split } = await issueMakeup({ fp: idOf(id).value, env: call.environment, from: call.from, to: call.to });
      return {
        data: filled({
          id: idFor("issue", fp),
          errorsSay: says.slice(0, call.limit).map(({ part, message, n, last, release }) => filled({ says: message, times: n, last: iso(last), release, part })),
          merged: merged.map(({ fp: part, name, message, events, by }) => ({ part, says: `${name}: ${message}`, times: events, by })),
          takenOut: split.map(({ fp: own, says: message, by }) => ({ id: idFor("issue", own), says: message, by })),
        }),
        more: Math.max(0, total - Math.min(says.length, call.limit)),
        notes: says.length ? undefined : ["None of its errors came in this period."],
      };
    },
  }),
];
