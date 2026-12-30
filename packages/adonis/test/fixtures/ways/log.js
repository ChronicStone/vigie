/** The logger of the app: evlog, made for Adonis by the app itself with what evlog gives for that. Vigie hears it, and gives nothing. */
import { bindNodeResponseLifecycle, defineFrameworkIntegration } from 'evlog/toolkit'
import { createLoggerStorage } from 'evlog/toolkit/storage'

const { storage, useLogger } = createLoggerStorage('request or job. Is ./log.js in the middleware of the server?', 'shop')
export { storage, useLogger }
const requests = defineFrameworkIntegration({
  name: 'adonis',
  extractRequest: ({ request }) => ({ method: request.method(), path: request.url(), headers: request.headers(), requestId: request.id() }),
  attachLogger: (ctx, log) => void (ctx.evlog = log),
  storage,
})
/** One event for each request. */
export default class LogMiddleware {
  async handle(ctx, next) {
    const { skipped, logger, finish, runWith } = requests.start(ctx)
    if (skipped) return next()
    // An app may say it at the end of the answer, and not of its own work.
    if (process.env.ENDS) {
      bindNodeResponseLifecycle(ctx.response.response, logger, finish)
      return runWith(next)
    }
    await runWith(next)
    await finish({ status: ctx.response.getStatus() })
  }
}
