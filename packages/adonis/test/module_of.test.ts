import { expect, test } from 'bun:test'
import { moduleOf } from '../src/module_of.ts'

class NewAccountController {}

test.each([
  ['() => import("#controllers/orders_controller")', 'orders'],
  ['#controllers/admin/users_controller', 'admin'],
  ['() => import("#checkout/controllers/pay_controller")', 'checkout'],
  ["async () => await import('../app/modules/billing/invoices_controller.js')", 'billing'],
  ['() => anything()', undefined],
])('%s belongs to %s', (importExpression, module) => {
  expect(moduleOf({ reference: '', importExpression })).toBe(module as string)
})

test('a class gives its own name, and a closure has none', () => {
  expect(moduleOf({ reference: [NewAccountController, 'store'], importExpression: null })).toBe('new_account')
  expect(moduleOf(() => {})).toBeUndefined()
})
