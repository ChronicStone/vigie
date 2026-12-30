/** What `defineTask` makes in Nitro, the server of Nuxt, TanStack Start and SolidStart. The plugin of `@vigiejs/web` puts this around each one, in the build. */
import { defineAdapter } from "./host.ts";
import { randomId } from "./recorder.ts";
import { whole } from "./runtime.ts";

type Event = { payload?: { scheduledTime?: unknown } };
type Task = { run(event: Event): unknown };
export const NITRO = { name: "@vigiejs/web/nitro", version: 1 } as const;
const host = defineAdapter(NITRO);

/** Nitro says neither when one should have begun nor whether it will be tried again, so neither is said. */
export const followed = <T extends Task>(name: string, task: T): T => ({
  ...task,
  async run(event: Event) {
    // Its clock says at what time. Anyone else who asks for it does not.
    const run = host.run(event?.payload?.scheduledTime === undefined ? { name, id: randomId(32), from: whole() } : { name, is: "cron" });
    try {
      const result = await run.within(async () => task.run(event));
      run.done();
      return result;
    } catch (error) {
      run.failed(error);
      throw error;
    }
  },
});
