import { vigie, event } from "@vigiejs/sdk";
import { z } from "zod";

export const bank = vigie.events("bank", {
  /** The bank answered. It says no with a 200, and only its body tells. */
  answered: event({ orderId: z.string(), bank: z.string(), result: z.enum(["accepted", "refused", "needs_3ds"]) }),
}, { owner: "Payments" });
