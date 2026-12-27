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
import type { AuditableLogger } from 'evlog'
import { defineFrameworkIntegration } from 'evlog/toolkit'
import { catchError, Observable, throwError } from 'rxjs'
import { resolveConfig, type VigieConfig, type VigieOptions } from './config.js'
import { briefly, CALL_PATH, closed, isFollowed, isOurs, type NodeRequest, PRESS, quietly, refusedBy } from '@vigiejs/sdk/app'
import { answersOf, bodyOf, errorOf, isKnown, paramsOf, readDefinitions } from './definitions.js'
import { connectEvents, flushEvents } from './events.js'
import { executionStorage, getActiveTraceContext, requestSpan } from './execution.js'
import { flushVigie, initVigie } from './logger.js'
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
  [WIDE]?: AuditableLogger
  [ROOT]?: Span
  route?: { path?: string }
  params?: unknown
  body?: unknown
  routeOptions?: { url?: string }
  user?: { id?: unknown; sub?: unknown }
  raw?: RawRequest
}
type RawResponse = { statusCode: number; writableFinished?: boolean; once: (event: 'finish' | 'close', listener: () => void) => unknown; setHeader: (name: string, value: string) => unknown; end: (body: string) => unknown }

const integration = defineFrameworkIntegration<RawRequest>({
  name: 'nestjs',
  extractRequest: (req) => ({
    method: req.method || 'GET',
    path: pathOf(req.originalUrl || req.url || '/'),
    headers: req.headers as Record<string, string>,
    requestId: typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : undefined,
  }),
  attachLogger: (req, logger) => {
    req[WIDE] = logger
  },
  storage: executionStorage,
})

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
  if (config?.ignorePaths?.includes(path)) return next()
  const { logger, finish, runWith, skipped } = integration.start(req)
  if (skipped) return next()
  const started = performance.now()
  req[ROOT] = isOurs() ? requestSpan() : undefined
  logger.set(getActiveTraceContext())
  let done = false
  const close = (aborted: boolean) => {
    if (done) return
    done = true
    // The client went away before the response was sent: 499, as nginx records it.
    const status = aborted ? 499 : res.statusCode
    const event = logger.getContext()
    const pattern = nameSpan(req)
    logger.set({
      status,
      ...(pattern && !event.route ? { route: { pattern } } : {}),
      durationMs: Math.round(performance.now() - started),
      ...(typeof event.outcome === 'string' ? {} : { outcome: aborted ? 'aborted' : status === 401 || status === 403 ? 'denied' : status >= 400 ? 'failed' : 'succeeded' }),
      ...(status >= 400 && typeof event.reason !== 'string' ? { reason: aborted ? 'CLIENT_ABORTED' : `HTTP_${status}` } : {}),
    })
    closed(logger)
    void quietly(() => finish({ status }))
  }
  res.once('finish', () => quietly(() => close(false)))
  res.once('close', () => quietly(() => close(true)))
  void runWith(() => next())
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
          if (status >= 500) logger.error(error instanceof Error ? error : new Error(String(error)))
          const refused = refusedBy(error)
          // What a refusal says to its caller stays between them: it may name somebody else, or repeat a piece of what they sent.
          const said = { ...(status < 500 && refused ? { messages: refused } : {}), ...(status < 500 && isKnown(error) ? { name: (error as Error).name } : {}), ...(status >= 500 || isKnown(error) ? errorOf(error) : {}) }
          logger.set({ reason: reasonOf(error, status), ...(Object.keys(said).length ? { error: said } : {}) })
        })
        return throwError(() => error)
      }),
    )
  }
}

/**
 * Sends every request, error and `@VigieJob` to Vigie. Every option defaults from the environment:
 * `VIGIE_URL`, `VIGIE_KEY`, `NODE_ENV`, and the name and version in package.json.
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
    for (const { metatype } of [...(discovery?.getProviders() ?? []), ...(discovery?.getControllers() ?? [])]) {
      if (typeof metatype !== 'function') continue
      if (isProcessor(metatype)) recordProcessor(metatype as never)
      if (metatype.name === 'SchedulerRegistry') recordRegistry(metatype as never)
      this.scheduled.push(...recordSchedules(metatype as never))
    }
  }

  static forRoot(options: VigieOptions = {}): DynamicModule {
    config = resolveConfig(options)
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
    await briefly(flushEvents())
    await flushVigie()
  }
}
