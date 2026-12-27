/** Which Nest module each controller and processor belongs to: `OrdersModule` is orders. One declared in the root module goes by its own name. */
const modules = new Map<unknown, string>()
const kebab = (name: string) => name.replace(/(?<=[a-z0-9])[A-Z]/g, (letter) => `-${letter}`).toLowerCase()
export function readModules(container: Iterable<{ metatype?: { name: string }; controllers: ReadonlyMap<unknown, unknown>; providers: ReadonlyMap<unknown, unknown> }>) {
  for (const { metatype, controllers, providers } of container) {
    const name = metatype?.name.replace(/Module$/, '') ?? ''
    for (const [key] of [...controllers, ...providers]) if (typeof key === 'function') modules.set(key, kebab(/^(App|Root)?$/.test(name) ? key.name.replace(/(Controller|Processor|Resolver|Gateway)$/, '') : name))
  }
}
export const moduleOf = (metatype: unknown) => modules.get(metatype)
