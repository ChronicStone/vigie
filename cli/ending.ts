/** What a command ends with, the same for all of them: a CI reads it, and nobody has to read the words. */
export const ENDS = { done: 0, /** What you wrote is wrong: a definition, a page, a file. */ wrong: 1, /** What you typed is. */ misused: 2, /** No Vigie answered. */ away: 3, /** One did, and said no. */ refused: 4 } as const;

class Ending extends Error {
  readonly code: number = ENDS.wrong;
}
export class Misused extends Ending {
  override readonly code = ENDS.misused;
}
export class Away extends Ending {
  override readonly code = ENDS.away;
}
export class Refused extends Ending {
  override readonly code = ENDS.refused;
  constructor(message: string, /** What it answered with: 401 is about who asks, and not about what. */ readonly status?: number) {
    super(message);
  }
}
export const codeOf = (error: unknown): number => (error instanceof Ending ? error.code : ENDS.wrong);
/** What a server that is there does not answer with: it restarts, or something in front of it has lost it. */
export const isAway = (status: number) => status >= 500 || status === 429;
