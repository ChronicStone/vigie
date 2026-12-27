/** The shop before its last release, as the map of the app reads it: what server/api/map.ts answered for fifty minutes of the demo. */
import type { Place, TrafficMap } from '../../../server/api/map.ts'

/** Of each kind: where it is, then its places, each with its id, its name and how much came to it. */
const PLACES: Record<string, [within: string | undefined, all: string]> = {
  service: [undefined, 'shop-api=shop-api=740'],
  module: ['service:shop-api', 'shop-api/accounts=Accounts=15, shop-api/customers=Customers=66, shop-api/tasks=Tasks=6, shop-api/payments=Payments=21, shop-api/orders=Orders=92, shop-api/cart=Cart=110, shop-api/checkout=Checkout=47, shop-api/products=Products=12, shop-api/help=Help=10, shop-api/dashboard=Dashboard=28, shop-api/other=Other=11, shop-api/notifications=Notifications=60, shop-api/search=Search=68, shop-api/catalogue=Catalogue=99, shop-api/exports=Exports=6, shop-api/auth=Auth=89'],
  caller: [undefined, 'browsers=Browsers=656, webhooks=Webhooks=21, keys=API keys=27, apps=Apps=25, others=Other clients=9, schedules=Schedules=36'],
  worker: ['service:shop-worker', 'shop-worker=2 workers=224'],
  queue: [undefined, 'webhooks.collect=webhooks.collect=10, paynest.payment.ingest=paynest.payment.ingest=21, paynest.scan=paynest.scan=10, paynest.customer.create=paynest.customer.create=3, parcelo.ship=parcelo.ship=3, emails.delivery-check=emails.delivery-check=3, tax.declare=tax.declare=5, pipedeck.company.sync=pipedeck.company.sync=3, tallio.invoices.sync=tallio.invoices.sync=3, receipts.render=receipts.render=21, receipts.email=receipts.email=120, parcelo.tracking.read=parcelo.tracking.read=10, exports.process=exports.process=6, tallio.customer.sync=tallio.customer.sync=3, carts.sweep=carts.sweep=3'],
  database: [undefined, 'postgresql=Postgres=2368'],
  table: ['database:postgresql', 'postgresql/price=price=133, postgresql/order=order=273, postgresql/account=account=291, postgresql/message=message=10, postgresql/cart_line=cart_line=133, postgresql/stock=stock=16, postgresql/receipt=receipt=161, postgresql/contract=contract=15, postgresql/variant=variant=98, postgresql/order_line=order_line=67, postgresql/product=product=101, postgresql/notification=notification=60, postgresql/parcel=parcel=10, postgresql/product_index=product_index=63, postgresql/customer=customer=187, postgresql/export=export=6, postgresql/session=session=88, postgresql/task=task=456, postgresql/shipment=shipment=76, postgresql/address=address=3, postgresql/mail=mail=121'],
  cache: [undefined, 'redis=Redis=778'],
  provider: [undefined, 'api.openai.com=Openai=20, models.internal=Models=3, api.anthropic.com=Anthropic=12, api.paynest.example=Paynest=78, api.taxbox.example=Taxbox=5, api.tallio.example=Tallio=6, api.parcelo.example=Parcelo=13, api.pipedeck.example=Pipedeck=3, api.postwing.example=Postwing=124'],
}
const WAYS: Record<string, string> = {
  'caller:browsers': 'module:shop-api/accounts 15, module:shop-api/customers 66, module:shop-api/tasks 6, module:shop-api/cart 110, module:shop-api/checkout 47, module:shop-api/orders 65, module:shop-api/dashboard 28, module:shop-api/notifications 60, module:shop-api/search 65, module:shop-api/catalogue 99, module:shop-api/exports 6, module:shop-api/auth 89',
  'caller:webhooks': 'module:shop-api/payments 21',
  'caller:keys': 'module:shop-api/orders 27',
  'caller:apps': 'module:shop-api/products 12, module:shop-api/help 10, module:shop-api/search 3',
  'caller:others': 'module:shop-api/other 9',
  'queue:webhooks.collect': 'worker:shop-worker 10',
  'caller:schedules': 'queue:webhooks.collect 10, queue:paynest.scan 10, queue:emails.delivery-check 3, queue:parcelo.tracking.read 10, queue:carts.sweep 3',
  'queue:paynest.payment.ingest': 'worker:shop-worker 21, queue:receipts.email 21, queue:tax.declare 5, queue:tallio.customer.sync 3, queue:receipts.render 21, queue:parcelo.ship 3',
  'queue:paynest.scan': 'worker:shop-worker 10',
  'queue:paynest.customer.create': 'worker:shop-worker 3',
  'queue:parcelo.ship': 'worker:shop-worker 3',
  'queue:emails.delivery-check': 'worker:shop-worker 3',
  'queue:tax.declare': 'worker:shop-worker 5',
  'queue:pipedeck.company.sync': 'worker:shop-worker 3',
  'queue:tallio.invoices.sync': 'worker:shop-worker 3',
  'queue:receipts.render': 'worker:shop-worker 21',
  'queue:receipts.email': 'worker:shop-worker 120',
  'queue:parcelo.tracking.read': 'worker:shop-worker 10, queue:receipts.email 100',
  'queue:exports.process': 'worker:shop-worker 6',
  'queue:tallio.customer.sync': 'worker:shop-worker 3, queue:tallio.invoices.sync 3',
  'queue:carts.sweep': 'worker:shop-worker 3',
  'module:shop-api/exports': 'queue:exports.process 6, cache:redis 6, table:postgresql/export 6',
  'module:shop-api/payments': 'queue:paynest.payment.ingest 21, table:postgresql/order 42, provider:api.paynest.example 21',
  'module:shop-api/accounts': 'queue:pipedeck.company.sync 3, cache:redis 15, table:postgresql/contract 15, table:postgresql/account 12',
  'module:shop-api/checkout': 'table:postgresql/price 23, table:postgresql/cart_line 23, cache:redis 71, table:postgresql/order 23, provider:api.paynest.example 23',
  'module:shop-api/customers': 'table:postgresql/account 279, cache:redis 66, table:postgresql/order 35, table:postgresql/customer 66',
  'module:shop-api/help': 'table:postgresql/message 10, provider:api.openai.com 20, table:postgresql/order 10, table:postgresql/parcel 10',
  'module:shop-api/orders': 'table:postgresql/order 46, cache:redis 65, table:postgresql/stock 16, table:postgresql/receipt 19, table:postgresql/order_line 46',
  'module:shop-api/catalogue': 'cache:redis 197, table:postgresql/variant 98, table:postgresql/product 98',
  'module:shop-api/search': 'provider:models.internal 3, table:postgresql/product 3, table:postgresql/product_index 63, cache:redis 65',
  'module:shop-api/cart': 'table:postgresql/cart_line 110, cache:redis 110, table:postgresql/price 110',
  'module:shop-api/dashboard': 'cache:redis 28, table:postgresql/order 54',
  'module:shop-api/notifications': 'cache:redis 60, table:postgresql/notification 60',
  'module:shop-api/products': 'provider:api.anthropic.com 12',
  'module:shop-api/auth': 'cache:redis 89, table:postgresql/session 88',
  'module:shop-api/tasks': 'cache:redis 6, table:postgresql/task 6',
  'worker:shop-worker': 'provider:api.paynest.example 34, table:postgresql/task 450, provider:api.taxbox.example 5, table:postgresql/shipment 76, table:postgresql/receipt 142, table:postgresql/address 3, table:postgresql/order 63, provider:api.tallio.example 6, table:postgresql/mail 121, provider:api.parcelo.example 13, provider:api.pipedeck.example 3, provider:api.postwing.example 124, table:postgresql/order_line 21, table:postgresql/customer 121',
}
/** What each queue asks of whom. */
const THROUGH: Record<string, string> = {
  'queue:paynest.customer.create': 'provider:api.paynest.example 3, table:postgresql/task 6',
  'queue:webhooks.collect': 'table:postgresql/task 20',
  'queue:tax.declare': 'provider:api.taxbox.example 5, table:postgresql/task 10',
  'queue:parcelo.ship': 'table:postgresql/shipment 6, table:postgresql/address 3, provider:api.parcelo.example 3, table:postgresql/task 6',
  'queue:receipts.render': 'table:postgresql/receipt 21, table:postgresql/task 42, table:postgresql/order 21, table:postgresql/order_line 21',
  'queue:exports.process': 'table:postgresql/task 12',
  'queue:paynest.scan': 'table:postgresql/task 20, provider:api.paynest.example 10',
  'queue:paynest.payment.ingest': 'table:postgresql/task 42, table:postgresql/order 42, provider:api.paynest.example 21',
  'queue:tallio.invoices.sync': 'table:postgresql/task 6, provider:api.tallio.example 3',
  'queue:receipts.email': 'table:postgresql/receipt 121, table:postgresql/mail 121, table:postgresql/task 242, table:postgresql/customer 121, provider:api.postwing.example 121',
  'queue:pipedeck.company.sync': 'table:postgresql/task 6, provider:api.pipedeck.example 3',
  'queue:parcelo.tracking.read': 'provider:api.parcelo.example 10, table:postgresql/shipment 70, table:postgresql/task 20',
  'queue:emails.delivery-check': 'provider:api.postwing.example 3, table:postgresql/task 6',
  'queue:tallio.customer.sync': 'provider:api.tallio.example 3, table:postgresql/task 6',
  'queue:carts.sweep': 'table:postgresql/task 6',
}

/** Where order 7779 waits, on its way. */
const WAIT = new Set(['paynest.payment.ingest', 'parcelo.ship'])

const read = (list: string) => list.split(', ').map((one) => {
  const at = one.lastIndexOf(' ')
  return { to: one.slice(0, at), calls: Number(one.slice(at + 1)) }
})
export const SHOP: TrafficMap = {
  times: [0],
  step: 3_000_000,
  minutes: 50,
  places: Object.entries(PLACES).flatMap(([kind, [within, all]]) => all.split(', ').map((one): Place => {
    const [id = '', name = '', calls] = one.split('=')
    return { id: `${kind}:${id}`, kind: kind as Place['kind'], name, in: within, calls: [Number(calls)], failed: [0], p95: 0, waiting: WAIT.has(id) ? 1 : 0 }
  })),
  ribbons: Object.entries(WAYS).flatMap(([from, list]) => read(list).map((way) => ({ from, ...way, failed: 0 }))),
  through: Object.entries(THROUGH).flatMap(([queue, list]) => read(list).map((way) => ({ queue, ...way }))),
  routes: [],
}
