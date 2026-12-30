import { defineConfig } from "@adonisjs/redis";
import type { InferConnections } from "@adonisjs/redis/types";
import env from "#start/env";

const { hostname: host, port, pathname } = new URL(env.get("REDIS_URL"));

const redis = defineConfig({
  connection: "main",
  connections: { main: { host, port: Number(port), db: Number(pathname.slice(1)) } },
});
export default redis;

declare module "@adonisjs/redis/types" {
  export interface RedisConnections extends InferConnections<typeof redis> {}
}
