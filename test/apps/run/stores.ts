/** What one app needs beside it, and nobody else reads: a database, a Redis, the server of Inngest. */
import { RedisClient, SQL } from "bun";
import { startInngest } from "../../integration/inngest-server.ts";

export type Need = "redis" | "postgres" | "inngest";

export async function openStores(app: string, needs: readonly Need[]) {
  const env: Record<string, string> = {};
  const drops: (() => Promise<unknown>)[] = [];
  if (needs.includes("redis")) {
    // Its own number in the server: BullMQ takes one queue for the same queue, whoever adds to it.
    const url = new URL(process.env.VIGIE_TEST_REDIS ?? "redis://127.0.0.1:6379");
    url.pathname = "/9";
    env.REDIS_URL = url.href;
    const empty = async () => {
      const redis = new RedisClient(url.href);
      await redis.send("FLUSHDB", []);
      redis.close();
    };
    await empty();
    drops.push(empty);
  }
  if (needs.includes("postgres")) {
    const server = process.env.VIGIE_TEST_APP_DB ?? "postgres://postgres:ci@127.0.0.1:5432/postgres";
    const name = `shop_${app}_${process.pid}`;
    const ask = async (statement: string) => {
      const sql = new SQL(server, { max: 1 });
      await sql.unsafe(statement);
      await sql.close();
    };
    await ask(`CREATE DATABASE ${name}`);
    drops.push(() => ask(`DROP DATABASE ${name} WITH (FORCE)`));
    env.DATABASE_URL = Object.assign(new URL(server), { pathname: `/${name}` }).href;
  }
  let inngest: Awaited<ReturnType<typeof startInngest>> | undefined;
  if (needs.includes("inngest")) {
    inngest = await startInngest();
    env.INNGEST_DEV = inngest.url;
    drops.push(async () => inngest!.stop());
  }
  /** Tells Inngest which functions the app has, as a deploy does. */
  const meet = (url: string) => inngest?.meet(url);
  return { env, meet, drop: () => Promise.all(drops.map((drop) => drop())) };
}
