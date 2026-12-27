import { z } from "zod";
import { count, lasting } from "../../answers/answer.ts";
import { switchFile, turnSwitch, type Behind, type SwitchFile } from "../../api/turn-switch.ts";
import { iso } from "../period.ts";
import { refuse } from "../refuse.ts";
import { type Call, tool } from "../tool.ts";

const input = z.strictObject({
  key: z.string().min(1),
  to: z.enum(["on", "off", "default"]).describe("default lets it follow the app's code again."),
  why: z.string().min(1).max(500).describe("Why, in one sentence. It is kept, here and in the app."),
  seen: z.string().nullable().describe("The revision switches.list gave, or null when it gave none. When somebody turned it since, nothing changes."),
  ends: z.iso.datetime({ offset: true }).optional().describe("When it goes back by itself."),
});
type Args = z.output<typeof input>;

const sentence = (text: string) => text.replace(/[.\s]+$/, "");
/** "crm is off since 2 h, by Ada: Their API is down" */
function standing({ switch: { key, on, unavailable, since, until, who, reason } }: SwitchFile, now: number) {
  if (unavailable) return `The app cannot read ${key}, so it holds its jobs`;
  return `${key} is ${on ? "on" : "off"}${since ? ` since ${iso(since)} (${lasting(now - since)})` : ""}${until ? `, until ${iso(until)}` : ""}${who ? `, by ${who}` : ""}${reason ? `: ${sentence(reason)}` : since ? "" : ". Nobody ever changed it"}`;
}
/** What becomes of the jobs of one queue. */
function becomes({ id, held, oldest, running, waiting, hourly }: Behind, on: boolean) {
  if (on) return held ? `${id}: ${count(held, "job")} ${held === 1 ? "waits" : "wait"}, the first since ${lasting(oldest)}. ${held === 1 ? "It starts" : "They start"} at once` : `${id}: nothing waits`;
  const now = [waiting && `${waiting} waiting now stay there`, running && `${running} running now ${running === 1 ? "ends" : "end"} as usual`].filter(Boolean).join(", ");
  return `${id}: ${now || "nothing runs or waits now"}. ${hourly ? `About ${hourly} an hour would wait` : "None ended there in the last hour"}`;
}

async function fileOf({ key }: Args, { environment, actor }: Call) {
  const file = await switchFile({ env: environment, key }, actor);
  if (file.why) refuse(file.why);
  return file;
}

export const turnSwitchTool = tool({
  name: "switches.turn",
  about: "Turn a switch of the app on or off, with a reason, and an end if you like. While it is off, the jobs of its queues are kept and none starts; once it is on, all of them start. Read switches.list first: it says what waits behind it, who turned it last, and its revision.",
  needs: "tasks:act",
  input,
  async change(args, call) {
    const file = await fileOf(args, call);
    if (file.switch.revision !== args.seen) refuse(`${standing(file, call.now)}. That is not the change you saw. Nothing was changed.`, "Read switches.list again.");
    const on = args.to === "default" ? file.switch.usual : args.to === "on";
    const says = args.to === "default" ? `Put ${args.key} back to its default, which is ${on ? "on" : "off"}` : `Turn ${args.key} ${args.to}`;
    return { says: `${says}${args.ends ? ` until ${iso(Date.parse(args.ends))}` : ""}: ${sentence(args.why)}`, items: [standing(file, call.now), ...file.queues.map((queue) => becomes(queue, on))] };
  },
  async run({ key, to, why, seen, ends }, { environment, actor }) {
    const now = await turnSwitch({ env: environment, key, to, reason: why, seen, ...(ends && { until: Date.parse(ends) }) }, actor);
    return { data: { says: `${key} is ${now.on ? "on" : "off"}`, ...(now.until && { until: iso(now.until) }), revision: now.revision }, next: now.on ? "find runs says how its jobs go." : "switches.list says how many jobs wait behind it." };
  },
});
