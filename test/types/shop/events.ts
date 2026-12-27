import { vigie, event, count, field } from "@vigiejs/sdk";
import { z } from "zod";

/** Only the search knows which engine answered, and how many products it found: the route sees a 200 either way. */
export const search = vigie.events("search", {
  /** Somebody looked for a product, and the list came back. */
  done: event({
    engine: field(z.enum(["new", "old"]), { values: { new: "New engine", old: "Old engine" } }),
    /** Products in the list. With none, the customer leaves. */
    found: count(),
  }, { label: "Searches" }),
}, { icon: "find", owner: "Discovery" });
