import type * as Http from '@adonisjs/core/types/http'

/** Adonis 7 writes the type of every route it knows. Adonis 6 has none, and any name is accepted there. */
type Known = 0 extends 1 & Http.RoutesList ? {} : Http.RoutesList
type Listed = Known extends { ALL: infer All } ? All : {}
/** Your routes, by name, with their params: `{ "orders.pay": { id: string } }`. */
export type RoutesOfApp = { [Name in keyof Listed]: Listed[Name] extends { params?: infer Params } ? NonNullable<Params> : unknown }

declare global {
  namespace Vigie {
    /** So that `route("orders.pay")` of `@vigiejs/sdk` completes from your own routes, and a renamed one stops compiling. */
    interface Routes extends RoutesOfApp {}
  }
}
