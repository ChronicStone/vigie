import '@adonisjs/core/types/http'

type ParamValue = string | number | bigint | boolean

export type ScannedRoutes = {
  ALL: {
    'orders.read': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
  }
  GET: {
    'orders.read': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
  }
  HEAD: {
    'orders.read': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
  }
}
declare module '@adonisjs/core/types/http' {
  export interface RoutesList extends ScannedRoutes {}
}