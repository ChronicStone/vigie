type Handler = ((...args: never) => unknown) | { reference: unknown; importExpression?: string | null }
const own = (file: string) => file.split('/').at(-1)!.replace(/\.[jt]s$/, '').replace(/_?controllers?$/i, '')

/**
 * The part of the app a route belongs to, read from where its controller is:
 * `#checkout/controllers/pay_controller` and `app/modules/checkout/…` are checkout, `#controllers/orders_controller` is orders.
 */
export function moduleOf(handler: Handler | undefined): string | undefined {
  if (!handler || typeof handler === 'function') return undefined
  // A route has one, for as long as the app runs.
  if (!known.has(handler)) known.set(handler, read(handler))
  return known.get(handler)
}
const known = new WeakMap<object, string | undefined>()
function read(handler: Exclude<Handler, (...args: never) => unknown>): string | undefined {
  const { importExpression, reference } = handler
  if (!importExpression) {
    const controller = Array.isArray(reference) ? (reference[0] as { name?: string }) : undefined
    return own(controller?.name ?? '').replace(/(?<=[a-z0-9])[A-Z]/g, (letter) => `_${letter}`).toLowerCase() || undefined
  }
  const path = /import\(\s*['"`]([^'"`]+)/.exec(importExpression)?.[1] ?? importExpression
  if (/[\s(]/.test(path)) return undefined
  const folder = /(?:^|\/)#?(?:modules|features|domains)\/([^/.]+)\//.exec(path)?.[1]
  if (folder) return folder
  const [first = '', second, ...rest] = path.replace(/^(?:\.{1,2}\/)+|^#/, '').replace(/^app\//, '').split('/')
  if (first !== 'controllers') return second === undefined ? own(first) || undefined : first
  return (rest.length ? second : second && own(second)) || undefined
}
