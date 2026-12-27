import { processBoard, type ProcessNow } from "../api/process-board.ts";
import { type Call } from "./tool.ts";

const HOUR = 3_600_000;
/** What the page Flows says at this moment, as it opens: over the last hour, with the same words for the same counts. */
export const processesNow = async (call: Call): Promise<ProcessNow[]> => (await processBoard({ env: call.environment, from: call.now - HOUR, to: call.now }, call.actor)).processes;
/** Counted over a week it is another figure: it never comes without its own name. */
export function weekOf(week: readonly { id: string; stuck: number; failed: number }[], id: string) {
  const found = week.find((each) => each.id === id);
  return { late: found?.stuck, failed: found?.failed };
}
const one = (noun: string) => (noun.endsWith("ies") ? `${noun.slice(0, -3)}y` : noun.replace(/s$/, ""));
/** "orders", "order" for one, and where they are when what follows them has no name for them. */
export const called = ({ noun, title }: ProcessNow, n: number) => (!noun ? `in "${title}"` : n === 1 ? one(noun) : noun);
/** "68 orders stuck, 4 late", in the words of the page. Empty when all goes well. */
export const troubleOf = (process: ProcessNow) => {
  const { stuck, late } = process;
  const first = stuck || late;
  return first ? `${first.toLocaleString("en-GB")} ${called(process, first)} ${stuck ? `stuck${late ? `, ${late.toLocaleString("en-GB")} late` : ""}` : "late"}` : "";
};
