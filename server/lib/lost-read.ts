import { ClickHouseError } from "./store-problem.ts";

/**
 * A read that nobody is there to hear fail: its page was left, or another read of the same page failed first. A promise
 * that fails unheard stops the process, and with it the events that are still in memory: a read is never worth that.
 * Anything else that nobody caught is a fault of ours, and stops the server as before.
 */
export function outliveLostReads() {
  process.on("unhandledRejection", (error) => {
    if (!(error instanceof ClickHouseError)) throw error;
    if (error.problem !== "left") console.error(`A read that nobody waited for failed: ${error.message}\n${error.sql.slice(0, 300)}`);
  });
}

/** Started now and waited for later, beside others: when one of them fails first, this one is already heard. Who waits for it still gets its error. */
export function early<T>(read: Promise<T>): Promise<T> {
  read.catch(() => {});
  return read;
}
