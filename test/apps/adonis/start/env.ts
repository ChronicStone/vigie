import { Env } from "@adonisjs/core/env";

export default await Env.create(new URL("../", import.meta.url), {
  NODE_ENV: Env.schema.enum(["development", "production", "test"] as const),
  PORT: Env.schema.number(),
  HOST: Env.schema.string({ format: "host" }),
  APP_NAME: Env.schema.string(),
  APP_KEY: Env.schema.secret(),
  REDIS_URL: Env.schema.string(),
  PARCELO_URL: Env.schema.string(),
  VIGIE_URL: Env.schema.string.optional({ format: "url", tld: false }),
  VIGIE_KEY: Env.schema.string.optional(),
});
