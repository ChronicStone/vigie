import { calls } from '@vigiejs/sdk/app'

/** What a decorator left on a class or a method. Nest brings reflect-metadata, and this package does not ask for it. */
export const metadataOf = (key: string, of: object) => (Reflect as unknown as { getMetadata?: (key: string, of: object) => unknown }).getMetadata?.(key, of)

/** Puts something around a method, and leaves it what Nest reads on it: its name, and the metadata of other decorators. */
export function around<M>(descriptor: TypedPropertyDescriptor<M>, call: (run: () => unknown, args: unknown[]) => unknown): TypedPropertyDescriptor<M> {
  const original = descriptor.value as unknown as (...args: unknown[]) => unknown
  const replaced = function (this: unknown, ...args: unknown[]) {
    return call(calls(() => original.apply(this, args), original), args)
  }
  Object.defineProperty(replaced, 'name', { value: original.name })
  // Nest reads handler metadata (@Process, @Cron, @OnEvent…) from the function itself: carry it over.
  for (const key of Reflect.ownKeys(original)) {
    if (key === 'length' || key === 'name' || key === 'prototype') continue
    try {
      Object.defineProperty(replaced, key, Object.getOwnPropertyDescriptor(original, key)!)
    } catch {}
  }
  const meta = Reflect as unknown as { getMetadataKeys?: (t: object) => unknown[]; getMetadata?: (k: unknown, t: object) => unknown; defineMetadata?: (k: unknown, v: unknown, t: object) => void }
  for (const key of meta.getMetadataKeys?.(original) ?? []) meta.defineMetadata?.(key, meta.getMetadata?.(key, original), replaced)
  descriptor.value = calls(replaced, original) as unknown as M
  return descriptor
}
