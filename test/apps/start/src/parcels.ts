import { vigieBullMQ } from "@vigiejs/sdk/bullmq";
import { Queue } from "bullmq";

export const parcels = vigieBullMQ().observe(
  new Queue<{ order: string }>("parcels", { connection: { url: process.env.REDIS_URL }, defaultJobOptions: { attempts: 3, backoff: 300 } }),
);

// An open connection to Redis keeps the server from leaving.
process.once("SIGTERM", () => parcels.close());
