/** What 2.3 gave to write on goes on, until 3.0. */
import { getActiveLogger, useLogger } from '../../index.js'

type Fields = { order: { id: number; total?: number } }
export function pay() {
  const log = useLogger()
  log.set({ order: { id: 7 }, anything: [1] })
  log.info('Stock read', { stock: 3 })
  log.warn('Stock is low')
  log.error(new Error('no'), { shelf: 4 })
  log.error('no')
  log.setLevel('warn')
  getActiveLogger()?.set({ shelf: 4 })
  const typed = useLogger<Fields>()
  typed.set({ order: { total: 12 } })
  // @ts-expect-error The fields are those that the app says.
  typed.set({ order: { id: 'seven' } })
  // As in 2.3.
  log.audit({ action: 'order.paid', actor: { type: 'user', id: 'u_1' } })
  log.audit.deny('Not the owner', { action: 'order.paid' })
  log.fatal('The safe is open', { safe: 2 })
  log.trace('Read from the copy')
  log.discard()
  void log.fork('order.print', async () => useLogger().set({ printer: 'p_1' }))
  return typed.getContext().order.id
}
