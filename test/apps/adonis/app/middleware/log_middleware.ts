import type { HttpContext } from "@adonisjs/core/http";
import type { NextFn } from "@adonisjs/core/types/http";
import { requests } from "#app/log";

export default class LogMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const { finish, runWith } = requests.start(ctx);
    try {
      await runWith(next);
    } catch (error) {
      await finish({ error: error as Error });
      throw error;
    }
    await finish({ status: ctx.response.getStatus() });
  }
}
