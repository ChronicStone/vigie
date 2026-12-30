import { vigieBullMQ } from "@vigiejs/sdk/bullmq";
import { Queue } from "bullmq";

export const connection = { url: process.env.REDIS_URL };
export const { observe } = vigieBullMQ();
export const parcels = observe(new Queue<{ order: string }>("parcels", { connection, defaultJobOptions: { attempts: 3, backoff: 300 } }));
