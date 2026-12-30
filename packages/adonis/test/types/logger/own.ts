/** An app writes with its own logger, under names of its own, beside what 2.3 gave: neither changes the other. */
import type { HttpContext } from '@adonisjs/core/http'
import { type AuditableLogger, createLogger } from 'evlog'
import { createLoggerStorage } from 'evlog/toolkit/storage'
import { useLogger as before, runWithEvent } from '../../../index.js'
import '../../../src/middleware.js'

type Fields = { order: { id: number } }
declare module '@adonisjs/core/http' {
  interface HttpContext {
    evlog: AuditableLogger<Fields>
  }
}
const audit = { action: 'order.paid', actor: { type: 'user', id: 'u_1' } } as const
const { storage, useLogger } = createLoggerStorage('request or job', 'shop')

export async function pay({ evlog, log }: HttpContext) {
  evlog.audit(audit)
  useLogger<Fields>().set({ order: { id: 7 } })
  // @ts-expect-error The fields are those of the app.
  evlog.set({ order: { id: 'seven' } })
  storage.run(createLogger(), () => useLogger().emit())
  // As in 2.3.
  log.set({ order: { id: 'seven' } })
  before().audit(audit)
  await runWithEvent({ operation: 'orders.pay' }, (own) => own.audit(audit))
}
