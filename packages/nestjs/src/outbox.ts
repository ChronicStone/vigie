import { channel } from 'node:diagnostics_channel'
import { context, isSpanContextValid, ROOT_CONTEXT, trace, type Context } from '@opentelemetry/api'
import { defer, lastValueFrom, type Observable } from 'rxjs'
import { acted, isOurs, isRead, keyOf, openOwn, outageOf, payloadOf, quietly, sendLine, unsent, whyOf } from '@vigiejs/sdk/app'
import { executionStorage, getActiveTraceContext, host, unseen } from './execution.js'
import { pressedBy } from './press.js'
import { inStep } from './step.js'
import { attempt, messages, type Ends } from './tasks.js'

/** What @nestjs/outbox keeps, gives and says. The package is not needed here. */
type Message = { id: string; topic: string; payload: unknown; headers: Record<string, string>; key: string | null; createdAt: number; availableAt: number; attempts: number; lastError: string | null }
type Told = { type: 'published' | 'retry-scheduled' | 'dead-lettered' | 'lease-lost'; message: Message; transport?: string; error?: unknown; delayMs?: number; reason?: string; durationMs?: number }
type Store = { claim?: Asks; markPublished?: Asks; deadLetter?: Asks; reschedule?: Asks; add: (tx: unknown, messages: Message[]) => unknown; /** Those that come with the package. */ executor?: { dialect: string; query: (sql: string, params: unknown[]) => Promise<{ id: string }[]> }; t?: { messages: string }; ids?: unknown }
type Outbox = { add: (...args: unknown[]) => unknown; storage: { messages: Store } }
type Asks = (...args: unknown[]) => Promise<unknown>
type Relay = { store?: Store; runOnce: () => Promise<unknown>; deliver: (message: Message, owner: string) => Promise<unknown> }
type Dispatcher = { run: (entry: { consumer: string }, ...args: unknown[]) => Promise<void> }
type Answer = { duplicate: boolean }
type Inbox = { process: (consumer: string, id: string, ...args: unknown[]) => Promise<Answer>; processInTransaction: (tx: unknown, consumer: string, id: string, work: unknown) => Answer | Promise<Answer> }
type Letters = { get: (id: string) => Promise<Message | undefined>; requeue: (target: unknown) => Promise<number>; purge: (target: unknown) => Promise<number> }

/** What it is about, in the words of the definitions, or the key that keeps it in order. That one can be somebody's address. */
const aboutOf = ({ topic, payload, key }: Pick<Message, 'topic' | 'payload' | 'key'>) => keyOf(topic, payload) ?? (key && !key.includes('@') ? key : undefined)
const isPromise = (value: unknown): value is Promise<unknown> => typeof (value as { then?: unknown } | undefined)?.then === 'function'

// ── Added ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A message is written in a transaction of the app, and exists once that commits, which nobody says. So nothing is said of
 * it until it is found there, or a relay here has it. One that was rolled back is never found, and never said.
 */
type Queued = Parameters<typeof host.queued>[0]
type Added = { store: Store; jobs: Queued[]; within: Context; looks: number; next: number; said?: boolean }
const added = new Map<string, Added>()
const EVERY = 500
const LOOK_AFTER = [EVERY, 2_000, 10_000, 60_000, 600_000]
/** What is followed here, and how much of it one question asks. Past that, a message is known when a relay takes it. */
const [MOST, AT_ONCE] = [10_000, 500]

const sayQueued = (jobs: readonly Queued[], within: Context) => context.with(within, () => jobs.forEach(host.queued))
function say(one: Added) {
  if (one.said) return
  one.said = true
  sayQueued(one.jobs, one.within)
}

/** Which of these are in the outbox for everybody. The store of an app of its own has no way to tell. */
async function present({ executor, t, ids }: Store, asked: string[]): Promise<string[]> {
  if (executor && t) {
    const places = asked.map((_, at) => (executor.dialect === 'mysql' ? '?' : `$${at + 1}::text`))
    return (await unseen(() => executor.query(`SELECT id FROM ${t.messages} WHERE id IN (${places.join(', ')})`, asked))).map(({ id }) => id)
  }
  return ids instanceof Map ? asked.filter((id) => ids.has(id)) : []
}

let looking: ReturnType<typeof setTimeout> | undefined
const lookLater = () => void (looking ??= setTimeout(() => void quietly(look), EVERY).unref())
async function look() {
  const now = Date.now()
  const all = [...new Set(added.values())].filter(({ said }) => !said)
  looking = undefined
  if (all.length) lookLater()
  const due = all.filter(({ next }) => next <= now)
  for (const one of due) one.next = now + (LOOK_AFTER[++one.looks] ?? Infinity)
  for (const store of new Set(due.map((one) => one.store))) {
    const ofStore = due.filter((one) => one.store === store)
    const asked = ofStore.flatMap(({ jobs }) => jobs.map(({ id }) => id))
    const there = new Set<string>()
    // A database that does not answer is asked again later.
    for (let first = 0; first < asked.length; first += AT_ONCE) for (const id of await present(store, asked.slice(first, first + AT_ONCE)).catch((error: unknown) => (unsent(error, 'The messages that were recorded could not be read again'), []))) there.add(id)
    for (const one of ofStore) {
      const left = one.jobs.filter(({ id }) => there.has(id))
      if (one.said || (!left.length && one.looks < LOOK_AFTER.length)) continue
      // Those that are gone already were taken by another app, which says it.
      for (const { id } of one.jobs) if (!there.has(id)) added.delete(id)
      one.jobs = left
      say(one)
    }
  }
}

const queuedOf = (message: Message): Queued => ({ id: message.id, name: message.topic, about: aboutOf(message), askedAt: new Date(message.createdAt) })
function follow(store: Store, batch: Message[], within: Context) {
  const jobs = batch.map((message): Queued => ({ ...queuedOf(message), ...(message.availableAt > message.createdAt ? { readyAt: new Date(message.availableAt) } : {}) }))
  // Whether it was committed is asked of the database, and only for Vigie.
  if (!jobs.length || !isRead()) return
  const one: Added = { store, jobs, within, looks: 0, next: Date.now() + LOOK_AFTER[0] }
  for (const { id } of jobs) added.set(id, one)
  for (const id of added.keys()) {
    if (added.size <= MOST) break
    added.delete(id)
  }
  lookLater()
}

/** The relay may be another app: the header that W3C made for this tells it which request a message comes from. */
const CARRIER = 'x-vigie'
function carry(batch: Message[], within: Context) {
  const text = host.carrier()
  if (text) for (const { headers } of batch) headers[CARRIER] ??= text
  const span = trace.getSpanContext(within)
  if (!span || !isSpanContextValid(span)) return
  for (const { headers } of batch) headers.traceparent ??= `00-${span.traceId}-${span.spanId}-0${span.traceFlags & 1}`
}
function carriedBy(headers: Record<string, string>): Context | undefined {
  const [, traceId, spanId, flags] = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(headers.traceparent ?? '') ?? []
  return traceId ? trace.setSpanContext(ROOT_CONTEXT, { traceId, spanId, traceFlags: Number.parseInt(flags, 16), isRemote: true }) : undefined
}

function watchStore(store: Store) {
  if (!isNew(store)) return
  const { add } = store
  store.add = (tx, batch) => {
    const within = context.active()
    quietly(() => carry(batch, within))
    const written = add.call(store, tx, batch)
    const noted = (value: unknown) => (quietly(() => follow(store, batch, within)), value)
    return isPromise(written) ? written.then(noted) : noted(written)
  }
}

/** A relay has it, so it was written. One that another app added says so itself, in its headers. */
function taken(message: Message) {
  const one = added.get(message.id)
  added.delete(message.id)
  if (one) return say(one)
  // Neither is the first time of one that is tried again, or that a person let go again.
  const within = message.attempts === 0 && message.lastError === null ? carriedBy(message.headers) : undefined
  if (within) sayQueued([queuedOf(message)], within)
}

// ── Delivered ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The deliveries going on, and what the package said of each. By the message itself: a relay may take back one that another here still has. */
const delivering = new WeakMap<Message, { told?: Told }>()
/** By their ids: why the store could not write down how it went, which the package only logs. */
const unwritten = new Map<string, { why?: string }>()

const infoOf = (message: Message) => {
  const { id, topic: kind, payload: asked, attempts, availableAt } = message
  const payload = payloadOf(kind, asked)
  return { id, kind, key: aboutOf(message), attempt: attempts + 1, waitMs: Math.max(0, Date.now() - availableAt), carrier: message.headers[CARRIER], ...(payload ? { payload } : {}) }
}

/** Several handlers failed: each says why. */
const whole = (error: unknown) => (error instanceof AggregateError ? Object.assign(new Error(`${error.message}: ${error.errors.map((one) => (one instanceof Error ? one.message : String(one))).join('; ')}`), { name: 'AggregateError', stack: error.stack }) : (error ?? new Error('It failed and did not say why')))

/** Writes how it went on the run going on. Throws when it failed, which is how a run fails. */
function settle(ends: Ends, told: Told | undefined, why?: string) {
  if (!told) return void (ends.lost = why ? `the outbox could not write it down: ${why}` : 'the outbox did not answer')
  const { type, message, transport, error, delayMs = 0, reason } = told
  if (type === 'lease-lost') return void (ends.lost = 'its lease had run out, and another relay may have it')
  const elsewhere = transport && transport !== 'local' ? { transport } : {}
  const more = (ends.more = type === 'retry-scheduled')
  executionStorage.getStore()?.set({
    ...(type === 'published' && elsewhere.transport ? { message: `${message.topic} handed over to ${transport}` } : {}),
    ...(more ? { task: { retryAt: new Date(Date.now() + delayMs).toISOString() } } : {}),
    ...(elsewhere.transport || reason ? { outbox: { ...elsewhere, ...(reason ? { deadLetter: reason } : {}) } } : {}),
  })
  if (type !== 'published') throw whole(error)
}

function listen() {
  for (const type of ['published', 'retry-scheduled', 'dead-lettered', 'lease-lost'])
    channel(`nestjs:outbox:${type}`).subscribe((event) => {
      const told = event as Told
      const run = delivering.get(told.message)
      if (run) return void (run.told = told)
      // A relay that the app made by itself: only how it ended is known.
      try {
        attempt(infoOf(told.message), (ends) => ((ends.took = told.durationMs), settle(ends, told)))
      } catch (error) {
        // One that did not arrive throws, and its run has it.
        if (told.type === 'published') unsent(error, 'A message of the outbox could not be followed')
      }
    })
}

/** One attempt, in a trace of its own: what the handlers do is under it, and it says what the relay wrote down of it. */
async function deliver(message: Message, run: () => Promise<unknown>) {
  let result: Promise<unknown> | undefined
  quietly(() => taken(message))
  try {
    await context.with(ROOT_CONTEXT, () =>
      attempt(infoOf(message), async (ends) => {
        const one: { told?: Told } = {}
        const kept: { why?: string } = {}
        delivering.set(message, one)
        unwritten.set(message.id, kept)
        try {
          await ofMessage(() => (result = run()))
        } finally {
          if (unwritten.get(message.id) === kept) unwritten.delete(message.id)
        }
        settle(ends, one.told, kept.why)
      }),
    )
  } catch (error) {
    // Once it was handed on, what is thrown is how it ended, and its run has it.
    if (!result) unsent(error, 'A message of the outbox could not be followed')
  }
  // Whatever became of the telemetry, the message is delivered once, and the relay hears of it as it would without us.
  return result ?? run()
}

const heardStores = new WeakSet<object>()
/** What the relay asks of its store, and only logs when it fails: the messages to send, and how each went. */
function hearStore(store: Store | undefined) {
  if (!store || heardStores.has(store)) return
  heardStores.add(store)
  const { claim } = store
  if (typeof claim === 'function') {
    const outage = outageOf('The outbox')
    store.claim = async (...args) => {
      try {
        const messages = await claim.apply(store, args)
        quietly(() => outage.works())
        return messages
      } catch (error) {
        quietly(() => outage.fails(whyOf(error)))
        throw error
      }
    }
  }
  for (const does of ['markPublished', 'deadLetter', 'reschedule'] as const) {
    const own = store[does]
    if (typeof own !== 'function') continue
    store[does] = async (...args) => {
      try {
        return await own.apply(store, args)
      } catch (error) {
        const kept = unwritten.get(String(args[0]))
        if (kept) kept.why = whyOf(error)
        throw error
      }
    }
  }
}

/** Says that the run going on is a message, so that what its inbox and its handlers say is of this run. */
function ofMessage<T>(run: () => T) {
  const log = executionStorage.getStore()
  if (log) messages.set(log, { did: new Set(), had: new Set() })
  return run()
}

/** An inbox answered: this consumer had the message already, or has done it now. */
function heard<T extends Answer>(consumer: string, messageId: string, answer: T): T {
  quietly(() => {
    const { duplicate } = answer
    const log = executionStorage.getStore()
    const inbox = { consumer, messageId, duplicate }
    if (!log) return sendLine(openOwn({ operation: 'inbox.processed', message: `${consumer} ${duplicate ? 'had the message already' : 'did the message'}`, inbox, ...getActiveTraceContext() }))
    messages.get(log)?.[duplicate ? 'had' : 'did'].add(consumer)
    // Of several consumers, the one that had it already is worth a word.
    if (duplicate || !log.getContext().inbox) log.set({ inbox })
    if (duplicate && isOurs()) trace.getActiveSpan()?.setAttribute('inbox.duplicate', true)
  })
  return answer
}

/** What `ClientProxyTransport` sends to another app. */
type Envelope = Pick<Message, 'id' | 'topic' | 'key' | 'headers' | 'createdAt' | 'payload'>
const isEnvelope = (data: unknown): data is Envelope => {
  const { id, topic, createdAt, headers } = (data ?? {}) as Partial<Envelope>
  return typeof id === 'string' && typeof topic === 'string' && typeof createdAt === 'number' && typeof headers === 'object' && headers !== null
}
/** A message of an outbox that comes from another app is a run here, caused by the one that sent it. */
export function received(data: unknown, kind: string, of: unknown, handle: () => Observable<unknown>): Observable<unknown> {
  if (!isEnvelope(data)) return handle()
  return defer(() => {
    const payload = payloadOf(kind, data.payload)
    const key = keyOf(kind, data.payload) ?? aboutOf(data)
    const within = trace.getActiveSpan() ? context.active() : (carriedBy(data.headers) ?? context.active())
    const info = { id: `${data.id}:${kind}`, kind, key, causedBy: data.id, waitMs: Math.max(0, Date.now() - data.createdAt), carrier: data.headers[CARRIER], ...(payload ? { payload } : {}) }
    return context.with(within, () => attempt(info, () => ofMessage(() => lastValueFrom(handle(), { defaultValue: undefined })), of))
  })
}

// ── Watched ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Naming more at once is an operation on the queue: each of them says so itself when it is taken. */
const NAMED = 100
/** A person let a dead letter go again, or gave it up. Which topic it had is asked first: afterwards one that was purged is gone. */
const acting = (letters: Letters, act: 'requeue' | 'ignore', run: (target: unknown) => Promise<number>) => async (target: unknown) => {
  const ids: string[] = typeof target === 'string' ? [target] : Array.isArray(target) ? target : []
  const before = ids.length <= NAMED ? (await unseen(() => Promise.all(ids.map((id) => letters.get(id)))).catch(() => [])).flatMap((one) => one ?? []) : []
  const asked: { by?: string; why?: string } | undefined = pressedBy.getStore()
  const count = await run.call(letters, target)
  quietly(() => {
    if (count !== before.length) return
    const { by = (executionStorage.getStore()?.getContext().user as { id?: string } | undefined)?.id, why } = asked ?? {}
    for (const message of before) sendLine(openOwn({ ...acted({ act, id: message.id, kind: message.topic, key: aboutOf(message), by, why }), ...getActiveTraceContext() }))
  })
  return count
}

/** By the name of its class, how each part is followed. These are methods of the package itself, so nothing is asked of the app. */
const PARTS: Record<string, { has: string[]; watch: (part: never) => void }> = {
  Outbox: {
    has: ['add', 'notify'],
    watch(outbox: Outbox) {
      const { add } = outbox
      outbox.add = (...args) => {
        // Not before: the store is settled when it is first read, and until then the app may register its own.
        quietly(() => watchStore(outbox.storage.messages))
        return add.apply(outbox, args)
      }
    },
  },
  OutboxRelay: {
    has: ['runOnce', 'deliver'],
    watch(relay: Relay) {
      const { runOnce, deliver: own } = relay
      // Once a second it finds nothing.
      relay.runOnce = () => {
        quietly(() => hearStore(relay.store))
        return unseen(() => runOnce.call(relay))
      }
      relay.deliver = (message, owner) => deliver(message, () => own.call(relay, message, owner))
    },
  },
  OutboxDispatcher: {
    has: ['run'],
    watch(dispatcher: Dispatcher) {
      const { run } = dispatcher
      dispatcher.run = (entry, ...args) =>
        inStep(entry.consumer, async () => {
          await run.call(dispatcher, entry, ...args)
          // One without an inbox does it each time.
          const inbox = messages.get(executionStorage.getStore()!)
          if (!inbox?.had.has(entry.consumer)) inbox?.did.add(entry.consumer)
        })
    },
  },
  OutboxInbox: {
    has: ['process', 'processInTransaction'],
    watch(inbox: Inbox) {
      const { process, processInTransaction } = inbox
      inbox.process = async (consumer, id, ...args) => heard(consumer, id, await process.call(inbox, consumer, id, ...args))
      inbox.processInTransaction = (tx, consumer, id, work) => {
        const answer = processInTransaction.call(inbox, tx, consumer, id, work)
        return isPromise(answer) ? answer.then((one) => heard(consumer, id, one)) : heard(consumer, id, answer)
      }
    },
  },
  OutboxDeadLetters: {
    has: ['get', 'requeue', 'purge'],
    watch(letters: Letters) {
      letters.requeue = acting(letters, 'requeue', letters.requeue)
      letters.purge = acting(letters, 'ignore', letters.purge)
    },
  },
}

const watched = new WeakSet<object>()
const isNew = (part: object) => !watched.has(part) && Boolean(watched.add(part))
let listens = false
/** Every message of @nestjs/outbox becomes a run, like the jobs of BullMQ, when the app has it. */
export function watchOutbox(providers: Iterable<{ instance?: unknown }>) {
  for (const { instance } of providers) {
    const part = PARTS[(instance as object | null | undefined)?.constructor?.name ?? '']
    if (!part?.has.every((method) => typeof (instance as Record<string, unknown>)[method] === 'function') || !isNew(instance as object)) continue
    part.watch(instance as never)
    if (!listens) listen()
    listens = true
  }
}
