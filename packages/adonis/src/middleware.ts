import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import type { AuditableLogger } from 'evlog'
import { defineFrameworkIntegration } from 'evlog/toolkit'
import { CALL_PATH, closed, isOurs, quietly, refusedBy } from '@vigiejs/sdk/app'
import { bodyOf, errorOf, isKnown, paramsOf, type answersOf } from './definitions.js'
import { executionStorage, getActiveTraceContext, requestSpan } from './execution.js'
import { moduleOf } from './module_of.js'

declare module '@adonisjs/core/http' {
  interface HttpContext {
    /** This request's event. Add what matters with `ctx.log.set({ order: { id } })`. */
    log: AuditableLogger
  }
}

const integration = defineFrameworkIntegration<HttpContext>({
  name: 'adonis',
  extractRequest: (ctx) => ({ method: ctx.request.method(), path: ctx.request.url(false), headers: ctx.request.headers(), requestId: ctx.request.id() }),
  attachLogger: (ctx, logger) => {
    ctx.log = logger
  },
  storage: executionStorage,
})

const statusOf = (error: unknown, fallback: number) => (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : fallback)
const reasonOf = (error: unknown, status: number) => {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)) return error.code
  return `HTTP_${status}`
}

/**
 * The router answers an error before the middleware hears of it, so it is noted when the app's exception handler gets it.
 * An app that replaces `handle` or `report` still calls the other, or `super`.
 */
const thrown = new WeakMap<object, unknown>()
export function noteErrors() {
  for (const method of ['handle', 'report'] as const) {
    const original = ExceptionHandler.prototype[method] as (error: unknown, ctx: HttpContext) => Promise<void>
    ExceptionHandler.prototype[method] = function (this: ExceptionHandler, error: unknown, ctx: HttpContext) {
      thrown.set(ctx, error)
      return original.call(this, error, ctx)
    }
  }
}

/** The id of whoever is signed in, when @adonisjs/auth knows it. Nothing else about them leaves the app. */
function userId(ctx: HttpContext) {
  const user = (ctx as { auth?: { user?: { id?: unknown } } }).auth?.user
  return user && (typeof user.id === 'string' || typeof user.id === 'number') ? String(user.id) : undefined
}

/** One event per request: route, status, outcome, duration, user, and whatever the app adds with ctx.log. */
export default class VigieMiddleware {
  static ignorePaths: string[] = []
  static answer: ReturnType<typeof answersOf>

  async handle(ctx: HttpContext, next: NextFn) {
    if (VigieMiddleware.answer && ctx.request.method() === 'POST' && ctx.request.url().endsWith(CALL_PATH)) {
      const { status, body } = await VigieMiddleware.answer(ctx.request.request)
      return ctx.response.status(status).json(body)
    }
    if (VigieMiddleware.ignorePaths.some((path) => ctx.request.url() === path)) return next()
    const { finish, logger, runWith, skipped } = integration.start(ctx)
    if (skipped) return next()
    const started = performance.now()
    const span = requestSpan()
    logger.set(getActiveTraceContext())
    let left = false
    const response = ctx.response.response
    response.once('close', () => void (left = !response.writableEnded))
    const close = (error: unknown, answered: number) => {
      // The caller went away before the answer: 499, as nginx records it. A failure of the app stays one.
      const gone = left && answered < 500
      const status = gone ? 499 : answered
      const event = logger.getContext()
      const module = moduleOf(ctx.route?.handler as Parameters<typeof moduleOf>[0])
      if (module && isOurs()) span?.setAttribute('vigie.module', module)
      const names = ctx.route ? [ctx.route.name, `${ctx.request.method()} ${ctx.route.pattern}`, ctx.route.pattern] : []
      const params = ctx.route && paramsOf(names, ctx.params)
      const body = ctx.route && bodyOf(names, ctx.request.body())
      if (error && status >= 500) logger.error(error instanceof Error ? error : new Error(String(error)))
      const refused = refusedBy(error)
      // An answer to the caller is not a failure of the app: it has a name only when the definitions speak of it. What it says
      // to that caller stays between them: it may name somebody else, or repeat a piece of what they sent.
      const said = error instanceof Error ? { ...(status < 500 && refused ? { messages: refused } : {}), ...(isKnown(error) ? { name: error.name } : {}), ...(status >= 500 || isKnown(error) ? errorOf(error) : {}) } : undefined
      logger.set({
        status,
        durationMs: Math.round(performance.now() - started),
        ...(ctx.route ? { route: { name: ctx.route.name, pattern: ctx.route.pattern, ...(params ? { params } : {}), ...(body ? { body } : {}) }, ...(typeof event.operation === 'string' ? {} : { operation: ctx.route.name ?? `${ctx.request.method()} ${ctx.route.pattern}` }) } : {}),
        ...(said && Object.keys(said).length ? { error: said } : {}),
        ...(typeof event.outcome === 'string' ? {} : { outcome: gone ? 'aborted' : status === 401 || status === 403 ? 'denied' : status >= 400 ? 'failed' : 'succeeded' }),
        ...(status >= 400 && typeof event.reason !== 'string' ? { reason: gone ? 'CLIENT_ABORTED' : reasonOf(error, status) } : {}),
        ...(userId(ctx) && !event.user ? { user: { id: userId(ctx) } } : {}),
      })
      closed(logger)
      return status
    }
    try {
      await runWith(next)
    } catch (error) {
      const status = quietly(() => close(error, statusOf(error, 500))) ?? statusOf(error, 500)
      await quietly(() => finish(status < 500 ? { status } : { error: error instanceof Error ? error : new Error(String(error)) }))
      throw error
    }
    const status = quietly(() => close(thrown.get(ctx), ctx.response.getStatus())) ?? ctx.response.getStatus()
    await quietly(() => finish({ status }))
  }
}
