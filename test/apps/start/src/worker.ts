import { vigieBullMQ } from "@vigiejs/sdk/bullmq";
import { Worker } from "bullmq";

const worker = vigieBullMQ().observe(
  new Worker<{ order: string }>(
    "parcels",
    async ({ data: { order } }) => {
      const answer = await fetch(`${process.env.PARCELO_URL}/labels`, { method: "POST", body: JSON.stringify({ order }) });
      if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
    },
    { connection: { url: process.env.REDIS_URL } },
  ),
);

process.once("SIGTERM", () => worker.close());
