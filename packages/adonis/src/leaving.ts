import type { OtelManager as Manager } from '@adonisjs/otel/manager'
import { allInTime, atLast } from '@vigiejs/sdk/app'

let shutdown: (() => Promise<unknown>) | undefined
export const endTraces = () => atLast(async () => {
  const end = shutdown
  shutdown = undefined
  await end?.()
})
/** What `start` began ends with the app, or with a script that imports `otel.ts` and has no app. */
export const endsWith = (then: () => Promise<unknown>) => {
  shutdown = then
  process.once('beforeExit', () => void (shutdown && endTraces()))
}

/** An app that ends does not wait for a Vigie that is away longer than for all the rest of it. What goes to somebody else has the time that it had. */
export function leavesInTime(manager: Manager, url: string) {
  if (!allInTime(manager.sdk, new URL(url).href.replace(/\/$/, ''))) return
  const { shutdown } = manager
  manager.shutdown = async () => {
    const isOver = shutdown.call(manager)
    await atLast(() => isOver)
    await isOver
  }
}
