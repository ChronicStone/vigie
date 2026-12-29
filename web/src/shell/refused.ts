import { errorStatus, errorText, queryClient } from "@web/lib/api.ts";
import type { ToldMany } from "@server/api/issues.ts";
import { count } from "@web/lib/say.ts";
import { refuse } from "../kit/index.ts";

/** Something that was pressed and not done, in the block it was pressed in. `again`: the same once more. */
export function sayRefused(error: unknown, again?: () => Promise<unknown>) {
  const status = errorStatus(error);
  const away = error instanceof TypeError || status === 503;
  // A sentence of the server is for a person. Without one, a machine was talking to another.
  const isSaid = error instanceof Error && /^\d{3}\|/.test(error.message);
  refuse({ away, says: away ? "Vigie does not answer" : isSaid ? errorText(error) : "It was not done", again: status < 500 ? undefined : again });
}

/** Many were asked for, and some of them were not there any more. In the words of what is done to many runs. */
export function sayGone({ all, gone }: ToldMany) {
  if (gone) refuse({ says: `${count(all - gone)} of ${count(all)} done, ${count(gone)} gone` });
}

/** The `onError` of everything that is pressed. Trying again is the same press, and what was to follow it follows. */
export function refused(error: Error) {
  const press = queryClient.getMutationCache().find({ predicate: ({ state }) => state.error === error });
  sayRefused(error, press && (() => press.execute(press.state.variables)));
}
