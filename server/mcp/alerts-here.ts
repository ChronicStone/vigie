import { environmentSaid } from "./place.ts";
import { alerts } from "../api/reliability.ts";
import { config } from "../config.ts";
import { type Call } from "./tool.ts";

/** Alerts watch one environment. Asked about another one, none of them say anything about it. */
export const alertsHere = ({ environment }: Call) => (environment === config.alertEnvironment ? alerts() : []);
export const ALERTS_ELSEWHERE = (call: Call) => (call.environment === config.alertEnvironment ? undefined : `Alerts watch ${environmentSaid(call, config.alertEnvironment)}, not ${environmentSaid(call)}.`);
