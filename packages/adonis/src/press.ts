import type { ApplicationService } from '@adonisjs/core/types'
import type { Press, Pressed, Presses } from '@vigiejs/sdk/app'

type Task = { id: string; state: string; standing: boolean; runs: number }
type Asks = { taskId: string; reason: string; actorId: string }
type Outbox = { getTask: (id: string) => Promise<Task> } & Record<(typeof DOES)[keyof typeof DOES], (asks: Asks) => Promise<Task>>

const DOES = { requeue: 'requeue', 'run-now': 'runNow', cancel: 'cancel', ignore: 'ignore' } as const
/** What adonis-outbox accepts. It stops no job that a worker has, and does one that went well only once. */
export const CAN: Presses['can'] = { requeue: ['failed', 'cancelled', 'skipped'], 'run-now': ['waiting', 'scheduled'], cancel: ['waiting', 'scheduled'], ignore: ['failed'] }

const STANDS: Record<string, string> = { QUEUED: 'It waits for its turn.', RUNNING: 'A worker has it.', DONE: 'It is done.', SKIPPED: 'It had nothing to do.', FAILED: 'It failed for good.', CANCELLED: 'It was cancelled.' }
const REFUSES: Record<string, (error: { state?: string }) => string> = {
  E_TASK_STATE_CONFLICT: ({ state = '' }) => STANDS[state] ?? `It is ${state}.`,
  E_TASK_STANDING_CANCEL: () => 'It runs on a schedule, which only its switch stops.',
  E_TASK_LIVE_DUPLICATE: () => 'Another job does the same already.',
  E_TASK_NOT_FOUND: () => 'The outbox has no such job any more.',
}

/** Does it by the package itself, for somebody in Vigie: its locks, its history, its events and its workers hear of it as ever. */
export const pressing = (app: ApplicationService) => async (input: object, { id: by }: { id: string }): Promise<Pressed> => {
  const { act, id, reason, seen, sure } = input as Press
  if (!Object.hasOwn(DOES, act) || typeof id !== 'string' || typeof reason !== 'string') return { refused: 'This version of the app does not know how to do that.' }
  const outbox = (await app.container.make('outbox' as never)) as Outbox
  try {
    // Each tick of a schedule is a run of its own for Vigie, and one task for the outbox.
    const task = await outbox.getTask(id.replace(/:\d+$/, ''))
    if (!sure && task.runs > seen) return { ask: `It ran again since. ${STANDS[task.state] ?? ''}`.trim() }
    await outbox[DOES[act as keyof typeof DOES]]({ taskId: task.id, reason, actorId: `vigie:${by}` })
    return { done: true }
  } catch (error) {
    const code = String((error as { code?: unknown } | null)?.code ?? '')
    if (!Object.hasOwn(REFUSES, code)) throw error
    return { refused: REFUSES[code]!(error as { state?: string }), ...(code === 'E_TASK_NOT_FOUND' ? { gone: true as const } : {}) }
  }
}
