import { type AppEndJson, type AppFlowJson, type AppStepJson } from "./app.ts";

/** What does a step: what it is on, then what does it as well. */
export const eachWay = ({ on, id, where, or = [] }: AppStepJson): readonly Omit<AppEndJson, "as">[] => [{ on, id, where }, ...or];
/** All that can happen to one that goes through a flow: its steps, however they are done, and what ends it. */
export const eachIn = ({ steps, ends = [] }: Pick<AppFlowJson, "steps" | "ends">): readonly Omit<AppEndJson, "as">[] => [...steps.flatMap(eachWay), ...ends];
