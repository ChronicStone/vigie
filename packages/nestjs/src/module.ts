import {
  Global,
  Inject,
  Optional,
  Injectable,
  Module,
  type CallHandler,
  type DynamicModule,
  type ExecutionContext,
  type MiddlewareConsumer,
  type NestInterceptor,
  type NestModule,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common'
import { APP_INTERCEPTOR, DiscoveryModule, DiscoveryService, HttpAdapterHost, ModulesContainer } from '@nestjs/core'
import type { Span } from '@opentelemetry/api'
import { catchError, Observable, throwError } from 'rxjs'
import { resolveConfig, type VigieConfig, type VigieOptions } from './config.js'
import { type Answer, askedBy, atLast, begin, bodyOf, CALL_PATH, closed, eventOf, hushed, isFollowed, isHeard, isKnown, isOurs, knownOf, type NodeRequest, noteRefusal, paramsOf, place, PRESS, quietly, refusedBy, requestLog, tellSeen, type AppLog, whenAnswered } from '@vigiejs/sdk/app'
import { answersOf, readDefinitions } from './definitions.js'
import { executionStorage, getActiveTraceContext, requestSpan } from './execution.js'
import { followLines } from './lines.js'
import { connectEvents, flushEvents, flushVigie, initVigie } from './logger.js'
import { moduleOf, readModules } from './modules.js'
import { received, watchOutbox } from './outbox.js'
import { allowsPresses, pressing, sayPresses, stopSaying } from './press.js'
import { isProcessor, watchQueues } from './queued.js'
import { forgetSchedules, recordRegistry, recordSchedules, watchSchedules, type Scheduled } from './schedules.js'
import { recordProcessor } from './tasks.js'

/** Where the request's event lives. Not `req.log`: on Fastify that is Fastify's own logger. */
const WIDE = Symbol.for('vigie.wideEvent')
/** The span of the whole request. What runs inside has spans of its own. */
const ROOT = Symbol.for('vigie.rootSpan')

/** The path alone. A malformed URL such as `//[` must not break the request. */
function pathOf(url: string) {
  try {
    return new URL(url, 'http://localhost').pathname
  } catch {
    return url.split(/[?#]/)[0] || '/'
  }
}

type RawRequest = {
  method?: string
  url?: string
  originalUrl?: string
  headers: Record<string, string | string[] | undefined>
  [WIDE]?: AppLog
  [ROOT]?: Span
  route?: { path?: string }
  params?: unknown
  body?: unknown
  routeOptions?: { url?: string }
  user?: { id?: unknown; sub?: unknown }
  raw?: RawRequest
}
type RawResponse = Answer & { statusCode: number; setHeader: (name: string, value: string) => unknown; end: (body: string) => unknown }

const statusOf = (error: unknown) => {
  if (error && typeof error === 'object') {
    if ('getStatus' in error && typeof error.getStatus === 'function') return Number(error.getStatus())
    if ('status' in error && typeof error.status === 'number') return error.status
  }
  return 500
}
const reasonOf = (error: unknown, status: number) => {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)) return error.code
  if (error instanceof Error && error.name !== 'Error' && !error.name.endsWith('Exception')) return error.name
  return `HTTP_${status}`
}
const userIdOf = (req: RawRequest) => {
  const id = req.user?.id ?? req.user?.sub
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

/** Without this the trace of every request is called "POST". Said again at the end: what a guard refuses never comes to the interceptor. */
function nameSpan(req: RawRequest) {
  const pattern = req.route?.path ?? req.routeOptions?.url
  if (pattern) (req[ROOT] ?? req.raw?.[ROOT])?.setAttribute('http.route', pattern).updateName(`${req.method} ${pattern}`)
  return pattern
}

let config: VigieConfig | undefined
let answer: ReturnType<typeof answersOf>

type Handle = (req: RawRequest, res: RawResponse, next?: (error?: unknown) => void) => void
/** One event per request, opened before routing so a 404 is recorded too. */
function middleware(req: RawRequest, res: RawResponse, next: (error?: unknown) => void) {
  const path = pathOf(req.originalUrl || req.url || '/')
  if (answer && req.method === 'POST' && path.endsWith(CALL_PATH)) {
    return void answer(req as unknown as NodeRequest).then(({ status, body }) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(body))
    }, next)
  }
  if (config?.settled.ignore.paths.includes(path)) return hushed(() => next())
  const { 'x-request-id': requestId } = req.headers
  const { log: logger, finish } = requestLog({ method: req.method || 'GET', path, requestId: typeof requestId === 'string' ? requestId : undefined }, res)
  req[WIDE] = logger
  askedBy(logger, () => userIdOf(req) ?? (req.raw && userIdOf(req.raw)))
  const started = performance.now()
  req[ROOT] = isOurs() ? requestSpan() : undefined
  logger.set(getActiveTraceContext())
  whenAnswered(res, (how) => {
    // The client went away before the response was sent: 499, as nginx records it.
    const aborted = how === 'left'
    const status = aborted ? 499 : res.statusCode
    const durationMs = Math.round(performance.now() - started)
    const pattern = nameSpan(req)
    return () => leave(aborted, status, durationMs, pattern)
  })
  const leave = (aborted: boolean, status: number, durationMs: number, pattern: string | undefined) => {
    const event = logger.getContext()
    logger.set({
      status,
      ...(pattern && !event.route ? { route: { pattern } } : {}),
      durationMs,
      ...(typeof event.outcome === 'string' ? {} : { outcome: aborted ? 'aborted' : status === 401 || status === 403 ? 'denied' : status >= 400 ? 'failed' : 'succeeded' }),
      ...(status >= 400 && typeof event.reason !== 'string' ? { reason: aborted ? 'CLIENT_ABORTED' : `HTTP_${status}` } : {}),
    })
    closed(logger)
    quietly(() => {
      const sent = finish({ status }, durationMs)
      if (isHeard()) tellSeen({ request: { adapter: '@vigiejs/nestjs', method: req.method ?? 'GET', ...(pattern && { route: pattern }), status, event: eventOf(logger.getContext(), sent) } })
    })
  }
  executionStorage.run(logger, next)
}

/** Inside the request: the route as written in the controller, the handler, the user, and any error. */
@Injectable()
class VigieInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'rpc') return received(context.switchToRpc().getData(), `${context.getClass().name}.${context.getHandler().name}`, context.getClass(), () => next.handle())
    if (context.getType() !== 'http') return next.handle()
    const req = context.switchToHttp().getRequest<RawRequest>()
    const logger = req[WIDE] ?? req.raw?.[WIDE]
    if (!logger) return next.handle()
    const pattern = nameSpan(req)
    const module = moduleOf(context.getClass())
    if (module) (req[ROOT] ?? req.raw?.[ROOT])?.setAttribute('vigie.module', module)
    const handler = `${context.getClass().name}.${context.getHandler().name}`
    const names = [handler, `${req.method} ${pattern}`, pattern]
    const [params, body] = [paramsOf(names, req.params), bodyOf(names, req.body)]
    logger.set({
      ...(pattern ? { route: { pattern, name: handler, ...(params ? { params } : {}), ...(body ? { body } : {}) } } : {}),
      ...(typeof logger.getContext().operation === 'string' ? {} : { operation: handler }),
      ...(userIdOf(req) ? { user: { id: userIdOf(req) } } : {}),
    })
    // Run the handler inside the event's context, so useLogger() works on Express and Fastify alike.
    const handled = new Observable<unknown>((subscriber) => executionStorage.run(logger, () => next.handle().subscribe(subscriber)))
    return handled.pipe(
      catchError((error: unknown) => {
        quietly(() => {
          const status = statusOf(error)
          noteRefusal(error, status)
          if (status >= 500) logger.error(error instanceof Error ? error : new Error(String(error)))
          const refused = refusedBy(error)
          // What a refusal says to its caller stays between them: it may name somebody else, or repeat a piece of what they sent.
          const said = { ...(status < 500 && refused ? { messages: refused } : {}), ...(status < 500 && isKnown(error) ? { name: (error as Error).name } : {}), ...(status >= 500 || isKnown(error) ? knownOf(error) : {}) }
          logger.set({ reason: reasonOf(error, status), ...(Object.keys(said).length ? { error: said } : {}) })
        })
        return throwError(() => error)
      }),
    )
  }
}

/**
 * Sends every request, error and `@VigieJob` to Vigie. Every option defaults from the environment:
 * the `VIGIE_*` variables, and the name and version in package.json.
 *
 * ```ts
 * @Module({ imports: [VigieModule.forRoot()] })
 * export class AppModule {}
 * ```
 */
@Global()
@Module({})
export class VigieModule implements NestModule, OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly scheduled: Scheduled[] = []
  /** Before BullMQ starts its workers and the schedules are read, which take the methods as they are then. */
  constructor(@Optional() @Inject(DiscoveryService) private readonly discovery?: DiscoveryService, @Optional() @Inject(ModulesContainer) container?: ModulesContainer, @Optional() @Inject(HttpAdapterHost) private readonly http?: HttpAdapterHost) {
    if (container) readModules(container.values() as never)
    // nest-commander: a command prints its result, which is no line of the app.
    if (container && !http?.httpAdapter) place().isCommand = [...container.values()].some(({ metatype }) => metatype?.name === 'CommandRunnerModule')
    for (const { metatype } of [...(discovery?.getProviders() ?? []), ...(discovery?.getControllers() ?? [])]) {
      if (typeof metatype !== 'function') continue
      if (isProcessor(metatype)) recordProcessor(metatype as never)
      if (metatype.name === 'SchedulerRegistry') recordRegistry(metatype as never)
      this.scheduled.push(...recordSchedules(metatype as never))
    }
  }

  static forRoot(options: VigieOptions = {}): DynamicModule {
    config = resolveConfig(options)
    if (config.url) followLines()
    begin(config.url ? options : { ...options, follow: {} })
    initVigie(config)
    connectEvents(config)
    answer = answersOf(config, allowsPresses(config) ? { [PRESS]: pressing } : {})
    return { module: VigieModule, imports: [DiscoveryModule], providers: [{ provide: APP_INTERCEPTOR, useClass: VigieInterceptor }] }
  }

  configure(consumer: MiddlewareConsumer) {
    // Where somebody else follows Express, a middleware is one more step in each of their traces. Around Express, it is none.
    const express = this.http?.httpAdapter?.getInstance() as { handle?: Handle } | undefined
    if (isFollowed() && express && typeof express.handle === 'function') {
      const { handle } = express
      express.handle = function (req, res, next) {
        middleware(req, res, (error) => (error ? next?.(error) : handle.call(this, req, res, next)))
      }
      return
    }
    consumer.apply(middleware).forRoutes('{*path}')
  }

  /** Before the outbox takes its first message, which it does as soon as the app has started. */
  onModuleInit() {
    watchOutbox(this.discovery?.getProviders() ?? [])
  }

  async onApplicationBootstrap() {
    const providers = this.discovery?.getProviders() ?? []
    const queues = watchQueues(providers)
    if (config) await readDefinitions(config)
    quietly(() => watchSchedules(providers, this.scheduled, queues))
    if (config) quietly(() => sayPresses(providers, allowsPresses(config!)))
  }

  async onApplicationShutdown() {
    forgetSchedules()
    stopSaying()
    await atLast(flushEvents)
    await flushVigie()
  }
}
