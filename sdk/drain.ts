import { LARGEST } from "./in-parts.ts";
import { fitting } from "./parts.ts";
import { say } from "./say.ts";

type Sending<Of> = {
  url: string;
  /** These, as they are sent. What cannot be written is left out. Undefined: nothing is left of them. */
  write(those: readonly Of[]): string | undefined;
  post(body: string): Promise<{ status: number }>;
  /** How many leave at once. It goes down for whoever finds that too large, and up again. */
  size: { now: number; most: number };
  /** A browser takes only so much at once. */
  inPage?: boolean;
};
/** The two that are about the key. */
export const isRefusal = (status?: number) => status === 401 || status === 403;
/** A proxy answers 404 while Vigie restarts, 408 when it was slow and 429 when it was too much. None of them is about what was sent, and those of the key are not either. */
const WAITS = [0, 401, 403, 404, 408, 425, 429];

/**
 * Sends what waited when it began, a part at a time. What an app says meanwhile is for the next turn: one that says something
 * all the time would never come out of this one, and what leaves beside it, such as its counts, would wait for ever. Never
 * throws: whatever happens here, the app goes on. Gives the answer that stopped it, where 0 is none. Undefined: all left.
 */
export async function drain<Of>(waiting: Of[], { url, write, post, size, inPage }: Sending<Of>): Promise<number | undefined> {
  let left = waiting.length;
  while (left > 0 && waiting.length) {
    const first = Math.min(left, size.now);
    const those = waiting.splice(0, inPage ? fitting(waiting.slice(0, first)).many : first);
    left -= those.length;
    let status: number;
    try {
      const body = write(those);
      if (body === undefined) continue;
      // Known before it leaves: half of them is what Vigie would ask for.
      status = those.length > 1 && body.length > LARGEST ? 413 : await post(body).then((answer) => answer.status, () => 0);
    } catch (error) {
      // Not one of them could be written. The next ones may.
      say(`${(error as Error).name}: left out.`);
      continue;
    }
    const isTooMuch = status === 413 && those.length > 1;
    const waits = WAITS.includes(status) || status > 499;
    if (waits || isTooMuch) waiting.unshift(...those);
    if (waits) return status;
    if (isTooMuch) {
      left += those.length;
      size.now = Math.ceil(those.length / 2);
    } else if (status > 299) say(`Vigie at ${url} answered ${status}: left out.`);
    else size.now = Math.min(size.most, size.now * 2);
  }
  return undefined;
}
