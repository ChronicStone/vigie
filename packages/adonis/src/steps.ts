import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import type { ApplicationService } from '@adonisjs/core/types'
import type { NextFn } from '@adonisjs/core/types/http'
import { context, createContextKey, type Span, SpanStatusCode, trace } from '@opentelemetry/api'
import { quietly } from '@vigiejs/sdk/app'

/** Where the HTTP instrumentation of OpenTelemetry reads the route from, as the answer leaves. */
type Asked = { route?: string }
const ASKED = createContextKey('OpenTelemetry SDK Context Key RPC_METADATA')

/** An answer that goes on for as long as the page is open says so. Its type may be given with the status, so it is read as both leave. */
function sayStream({ response: { response } }: HttpContext, span: Span) {
  const { writeHead } = response
  // Named first, as `answered.ts` of the SDK says.
  const saying = function (this: typeof response, ...given: unknown[]) {
    const answer = Reflect.apply(writeHead, this, given) as typeof response
    quietly(() => {
      const inline = given.find((each): each is Record<string, unknown> => typeof each === 'object' && each !== null && !Array.isArray(each))
      const type = Object.entries(inline ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? this.getHeader('content-type')
      if (String(type).toLowerCase().includes('text/event-stream')) span.setAttribute('http.connection_type', 'sse')
    })
    return answer
  } as typeof writeHead
  response.writeHead = saying
}

/** What Adonis alone knows of a request, on its step: the route, and who asks. It runs once the route is found. */
export default class StepMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const span = trace.getActiveSpan()
    if (!span) return next()
    quietly(() => {
      const { route } = ctx
      const { user } = (ctx as { auth?: { user?: { id?: unknown; email?: string; role?: string } } }).auth ?? {}
      if (route?.pattern) {
        const asked = context.active().getValue(ASKED) as Asked | undefined
        if (asked) asked.route = route.pattern
        span.updateName(`${ctx.request.method()} ${route.pattern}`)
        span.setAttribute('http.route', route.pattern)
      }
      span.setAttributes({ 'adonis.route.name': route?.name ?? 'unknown', ...(user && { 'user.id': String(user.id), ...(user.email && { 'user.email': user.email }), ...(user.role && { 'user.roles': [user.role] }) }) })
      sayStream(ctx, span)
    })
    const answer = await next()
    span.setAttribute('http.response.status_code', ctx.response.getStatus())
    return answer
  }
}

/** For an app that begins with `start`. One of 2.3 may still list the provider and the middleware of @adonisjs/otel, which say the same. */
export async function sayRequests(app: ApplicationService) {
  const router = await app.container.make('router')
  router.use([() => import('./steps.js')])
  const { report } = ExceptionHandler.prototype
  ExceptionHandler.prototype.report = function (this: ExceptionHandler, error: unknown, ctx: HttpContext) {
    const span = trace.getActiveSpan() as (Span & { status?: { code?: number } }) | undefined
    const done = report.call(this, error as never, ctx)
    if (span && error instanceof Error && span.status?.code !== SpanStatusCode.ERROR) {
      span.recordException(error)
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message })
    }
    return done
  }
}
