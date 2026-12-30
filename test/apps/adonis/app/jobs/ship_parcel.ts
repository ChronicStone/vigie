import { Job } from "@adonisjs/queue";
import type { JobOptions } from "@adonisjs/queue/types";
import { withLogger } from "#app/log";
import env from "#start/env";

export default class ShipParcel extends Job<{ order: string }> {
  static options: JobOptions = { queue: "default", maxRetries: 2 };

  execute() {
    return withLogger("parcel.ship", async (log) => {
      const { order } = this.payload;
      const answer = await fetch(`${env.get("PARCELO_URL")}/labels`, { method: "POST", body: JSON.stringify({ order }) });
      log.set({ parcel: { answered: answer.status } });
      if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
    });
  }
}
