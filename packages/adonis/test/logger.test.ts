import { expect, test } from 'bun:test'
import { openOwn } from '@vigiejs/sdk/app'
import '../src/execution.js'
import { flushVigie, initVigie } from '../src/logger.js'

test('a Vigie that never answers does not hold an app that stops', async () => {
  let asked = 0
  const deaf = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: () => (asked++, new Promise<Response>(() => {})) })
  try {
    initVigie({ url: deaf.url.href, service: 'shop', environment: 'production', pretty: false } as never)
    openOwn({ message: 'order paid' }).emit()
    const started = performance.now()
    await flushVigie(100)
    expect(asked).toBe(1)
    expect(performance.now() - started).toBeLessThan(1_000)
  } finally {
    void deaf.stop(true)
  }
})
