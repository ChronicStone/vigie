import { type Problem } from "../../sdk/json/index.ts";

/** A question that cannot be answered, and why. `answer` turns it into the "failed" state; it never leaves this folder. */
export class Refused extends Error {
  constructor(readonly problem: Problem) {
    super(problem.says);
    this.name = "Refused";
  }
}

export const refuse = (at: string, says: string, fix?: string): never => {
  throw new Refused({ at, says, ...(fix ? { fix } : {}) });
};
