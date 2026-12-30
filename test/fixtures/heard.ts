/** What the events of an app are as they leave it, for a test that runs a piece of the app without the app. */
import { hearEvents } from "@vigiejs/sdk/app";

export type Heard = Record<string, unknown> & { timestamp: string; level: string; service?: string };
let stop: (() => void) | undefined;
/** One listens at a time: a test that begins hears nothing for the one before it. */
export function listenTo(hear: (event: Heard) => void) {
  stop?.();
  stop = hearEvents((event) => hear(event as Heard));
}
