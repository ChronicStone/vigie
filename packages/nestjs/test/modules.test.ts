import { expect, test } from 'bun:test'
import { moduleOf, readModules } from '../src/modules.ts'

class OrdersController {}
class ShipParcelProcessor {}
class HealthController {}
class CustomerOrdersModule {}
class AppModule {}

test('a controller and a processor belong to the module that declares them', () => {
  const of = (...classes: object[]) => new Map(classes.map((each) => [each, {}]))
  readModules([
    { metatype: CustomerOrdersModule, controllers: of(OrdersController), providers: of(ShipParcelProcessor) },
    { metatype: AppModule, controllers: of(HealthController), providers: new Map([['CONFIG', {}]]) },
  ])
  expect(moduleOf(OrdersController)).toBe('customer-orders')
  expect(moduleOf(ShipParcelProcessor)).toBe('customer-orders')
  expect(moduleOf(HealthController)).toBe('health')
  expect(moduleOf(AppModule)).toBeUndefined()
})
