/** What the app of a test says on its events, whatever its framework: each shape and each secret that an app may put there. */
export class OutOfStock extends Error {
  code = 'OUT_OF_STOCK'
  status = 503
  sku = 'MUG'
}
export const broken = () => new OutOfStock('No stock for ada@shop.example, key sk_live_' + 'x'.repeat(16), { cause: new TypeError('fetch failed') })

export function sayAll(log) {
  log.set({ order: { id: 7, lines: ['MUG'], total: { amount: 12.5, currency: 'EUR' } }, tags: ['web'], none: null, nothing: undefined, isPaid: true })
  log.set({ order: { lines: ['PEN'], total: { amount: 14 } }, tags: ['new'], none: 'now', isPaid: null })
  log.set({ at: new Date(0), big: { id: 9007199254740993n }, deep: { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }, empty: {}, list: [], rows: [{ sku: 'MUG', by: 'ada@shop.example' }, { sku: 'PEN' }], mixed: [1, 'two', null, true], 'dotted.key': 1, half: 0.5, less: -3, words: 'two\nlines' })
  log.set({ password: 'door-4821', apiToken: 'x-91', user: { id: 'u_1', secret: 'z' }, card: 'paid with 4242 4242 4242 4242', bearer: 'Bearer abcdefghijklmnop0123456789', iban: 'FR7630006000011234567890189', from: '203.0.113.42', phone: '+33 6 12 34 56 78', jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl', link: 'https://shop.example/reset/a8f2?token=SECRET&page=2', query: 'Failed query: select * from people where mail = $1\nparams: ada@shop.example' })
  log.info('Stock read', { stock: { left: 3 } })
  log.warn('Stock is low for ada@shop.example', { stock: { low: true } })
  log.info({ step: 'packed' })
}
