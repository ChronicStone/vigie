import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { type AppLog, askedBy, besideWords, bodyOf, CALL_PATH, giving, hushed, isKnown, isOurs, knownOf, lastly, noteRefusal, openedAt, paramsOf, quietly, refusedBy, requestLog, unheard, whenAnswered } from '@vigiejs/sdk/app'
import type { answersOf } from './definitions.js'
import { host, requestSpan } from './execution.js'
import type { VigieConfig } from './define_config.js'
import { moduleOf } from './module_of.js'
import { statusOf } from './status.js'

declare module '@adonisjs/core/http' {
  interface HttpContext {
    /**
     * This request's event: `ctx.log.set({ order: { id } })`.
     * @deprecated Until 3.0. Write with the logger of your app, on a field of its own such as `ctx.evlog`, or say it with `set` of a `vigie.context`.
     */
    log: AppLog
  }
}

/**
 * The router answers an error before the middleware hears of it, so it is noted when the app's exception handler gets it.
 * An app that replaces `handle` or `report` still calls the other, or `super`.
 */
const thrown = new WeakMap<object, unknown>()
type Told = { context(ctx: HttpContext): unknown }
const PLAIN = (ExceptionHandler.prototype as unknown as Told).context
/** What the handler of the app adds to that line, such as a tenant, is of the request. */
function sayContext(handler: ExceptionHandler, ctx: HttpContext) {
  const { context } = handler as unknown as Told
  if (context === PLAIN) return
  const { 'x-request-id': _, ...own } = { ...(context.call(handler, ctx) as Record<string, unknown>) }
  if (Object.keys(own).length) ctx.log.set(own)
}
export function noteErrors() {
  for (const method of ['handle', 'report'] as const) {
    const original = ExceptionHandler.prototype[method] as (error: unknown, ctx: HttpContext) => Promise<void>
    ExceptionHandler.prototype[method] = function (this: ExceptionHandler, error: unknown, ctx: HttpContext) {
      thrown.set(ctx, error)
      quietly(() => noteRefusal(error, statusOf(error)))
      // Its line of what the request says itself, with the same error, is one more to read. An error that has a report of its own writes what it wants.
      const isOwn = typeof (error as { report?: unknown } | null | undefined)?.report === 'function'
      if (method !== 'report' || isOwn || !ctx.log) return original.call(this, error, ctx)
      quietly(() => sayContext(this, ctx))
      return unheard(() => original.call(this, error, ctx))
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
  static user: VigieConfig['user']

  async handle(ctx: HttpContext, next: NextFn) {
    if (VigieMiddleware.answer && ctx.request.method() === 'POST' && ctx.request.url().endsWith(CALL_PATH)) {
      const { status, body } = await VigieMiddleware.answer(ctx.request.request)
      return ctx.response.status(status).json(body)
    }
    if (VigieMiddleware.ignorePaths.some((path) => ctx.request.url() === path)) return hushed(() => next())
    const { finish, log } = requestLog({ method: ctx.request.method(), path: ctx.request.url(false), requestId: ctx.request.id() }, ctx.response.response)
    ctx.log = log
    const who = () => VigieMiddleware.user?.(ctx) ?? userId(ctx)
    askedBy(log, who)
    const span = requestSpan()
    // Adonis sends the answer after its middleware, and what the app writes as it leaves is of this request too.
    const { response } = ctx
    const send = response.finish
    // Named first, as `answered.ts` of the SDK says: assigned where it is written, it would hold the request long after its answer.
    const finishWithin = () => request.within(() => send.call(response));
    response.finish = finishWithin
    const began = performance.now()
    const opened = openedAt(response.response)
    let [how, took]: [Parameters<typeof finish>[0], number] = [{ status: 500 }, 0]
    const { traceparent } = ctx.request.headers()
    const headers = new Headers(typeof traceparent === 'string' ? { traceparent } : {})
    const request = giving(log, () => finish(how, took), () => host.request({ method: ctx.request.method(), headers }))
    /** Adonis writes the answer after this, and it is over once that has left. */
    const close = (error: unknown, answered: number, hasThrown = false) => {
      quietly(() => {
        // Its span may be over before its event is.
        const module = moduleOf(ctx.route?.handler as Parameters<typeof moduleOf>[0])
        if (module && isOurs()) span?.setAttribute('vigie.module', module)
      })
      whenAnswered(ctx.response.response, (over, at) => {
        took = Math.round(at - began)
        return () => leave(error, answered, hasThrown, over === 'left')
      }, opened)
    }
    const leave = (error: unknown, answered: number, hasThrown: boolean, left: boolean) => {
      // The caller went away before the answer: 499, as nginx records it. A failure of the app stays one.
      const gone = left && answered < 500
      const status = gone ? 499 : answered
      how = hasThrown && status >= 500 ? { error: error instanceof Error ? error : new Error(String(error)) } : { status }
      quietly(() => {
        lastly(request, { durationMs: took })
        const event = log.getContext()
        const names = ctx.route ? [ctx.route.name, `${ctx.request.method()} ${ctx.route.pattern}`, ctx.route.pattern] : []
        const params = ctx.route && paramsOf(names, ctx.params)
        const body = ctx.route && bodyOf(names, ctx.request.body())
        // An answer to the caller is not a failure of the app: it has a name only when the definitions speak of it. What it says
        // to that caller stays between them: it may name somebody else, or repeat a piece of what they sent.
        const refused = status < 500 && error instanceof Error ? refusedBy(error) : undefined
        const said = status < 500 && error instanceof Error ? { ...(refused ? { messages: refused } : {}), ...(isKnown(error) ? { name: error.name, ...knownOf(error) } : {}) } : {}
        if (Object.keys(said).length) lastly(request, { error: said })
        const more = status >= 500 && besideWords(error)
        if (more) lastly(request, { error: more })
        log.set({
          ...(ctx.route ? { route: { name: ctx.route.name, pattern: ctx.route.pattern, ...(params ? { params } : {}), ...(body ? { body } : {}) }, ...(ctx.route.name && typeof event.operation !== 'string' ? { operation: ctx.route.name } : {}) } : {}),
          ...(gone && typeof event.outcome !== 'string' ? { outcome: 'aborted' } : {}),
          ...(gone && typeof event.reason !== 'string' ? { reason: 'CLIENT_ABORTED' } : {}),
          ...(!event.user && who() ? { user: { id: who() } } : {}),
        })
      })
      request.end({ route: ctx.route?.pattern, status, error })
    }
    try {
      await request.within(next)
    } catch (error) {
      close(error, statusOf(error) ?? 500, true)
      throw error
    }
    close(thrown.get(ctx), ctx.response.getStatus())
  }
}
