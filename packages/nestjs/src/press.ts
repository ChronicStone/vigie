import { AsyncLocalStorage } from 'node:async_hooks'
import { isRead, quietly, sendUnprinted, standsLike, type Press, type Pressed, type Presses } from '@vigiejs/sdk/app'
import type { VigieConfig } from './config.js'
import { unseen } from './execution.js'

type Letters = { get: (id: string) => Promise<unknown>; list: (query: { limit: number }) => Promise<{ topic: string }[]>; requeue: (id: string) => Promise<number>; purge: (id: string) => Promise<number> }
type Provider = { instance?: unknown }

/** @nestjs/outbox acts on what failed for good, and on nothing else. */
const CAN = { requeue: ['failed'], purge: ['failed'] } as const satisfies Presses['can']
let letters: Letters | undefined
/** Who is pressing in Vigie, and why, while the package does it. */
export const pressedBy = new AsyncLocalStorage<{ by: string; why: string }>()

export const allowsPresses = ({ allow, answers }: Pick<VigieConfig, 'allow' | 'answers'>) => Boolean(allow?.jobs && answers)

/** Does it by the package itself, so that its relay hears of it as ever. */
export async function pressing(input: object, { id: by }: { id: string }): Promise<Pressed> {
  const { act, id, reason: why } = input as Press
  if (!Object.hasOwn(CAN, act) || typeof id !== 'string' || typeof why !== 'string') return { refused: 'This version of the app does not know how to do that.' }
  if (!letters) return { refused: 'This app has no outbox.' }
  const count = await pressedBy.run({ by: `vigie:${by}`, why }, () => letters![act as keyof typeof CAN](id))
  return count ? { done: true } : { refused: 'It is no dead letter any more.', gone: true }
}

const [FIRST_AFTER, EVERY, LAST_ONES] = [1_000, 60_000, 200]
let saying: ReturnType<typeof setTimeout> | undefined
/** Says once a minute on which topics one may act: those handled here, and those of the last dead letters, which may go to another app. When it is no longer allowed, that is said once. */
export function sayPresses(providers: Iterable<Provider>, allowed: boolean, send = sendUnprinted) {
  const parts = [...providers].map(({ instance }) => instance as object | null | undefined)
  const named = (name: string) => parts.find((part) => part?.constructor?.name === name)
  letters = named('OutboxDeadLetters') as Letters | undefined
  const { topics: handled = [] } = (named('OutboxDispatcher') ?? {}) as { topics?: readonly string[] }
  const topics = new Set(handled)
  if (!letters) return
  const say = async () => {
    if (isRead()) await quietly(async () => {
      if (!allowed) return send(standsLike({ kinds: [], presses: [] }))
      for (const { topic } of await unseen(() => letters!.list({ limit: LAST_ONES }))) topics.add(topic)
      send(standsLike({ kinds: [], presses: [{ can: CAN, kinds: [...topics] }] }))
    }, 'The dead letters of the outbox could not be read')
    if (saying && allowed) saying = setTimeout(say, EVERY).unref()
  }
  saying = setTimeout(say, FIRST_AFTER).unref()
}
export function stopSaying() {
  clearTimeout(saying)
  saying = undefined
}
