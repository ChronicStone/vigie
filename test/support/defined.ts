import { collect, type Collected } from "../../sdk/collected.ts";
import { shared } from "../../sdk/runtime.ts";

/** What this writes down, and nothing that another test did. */
export function defined(write: () => void): Collected {
  const all = shared();
  const before = [all.defined, all.definitions, all.around, all.contexts, all.carried] as const;
  Object.assign(all, { defined: [], definitions: new Map(), around: new Map(), contexts: new Map(), carried: new Map() });
  try {
    write();
    return collect();
  } finally {
    [all.defined, all.definitions, all.around, all.contexts, all.carried] = before;
  }
}
