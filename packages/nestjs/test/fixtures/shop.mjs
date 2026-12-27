/** A shop on Nest, started as an app is: the first line of `init`, and nothing said about traces. */
import '@vigiejs/nestjs/register'
import 'reflect-metadata'
import { trace } from '@opentelemetry/api'
import { ConflictException, Controller, Get, Injectable, Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { VigieJob, VigieModule } from '@vigiejs/nestjs'

/** What a decorator does, for a file that no compiler reads. */
const on = (type, method, decorator) => {
  const own = Object.getOwnPropertyDescriptor(type.prototype, method)
  Object.defineProperty(type.prototype, method, decorator(type.prototype, method, own) ?? own)
}
/** A span that the app opens itself, which its error crosses. */
const step = (name, run) =>
  trace.getTracer('shop').startActiveSpan(name, async (span) => {
    try {
      return await run()
    } catch (error) {
      span.recordException(error)
      span.setStatus({ code: 2, message: error.message })
      throw error
    } finally {
      span.end()
    }
  })
const taken = async () => {
  throw new ConflictException('This number already belongs to Ada Lovelace.')
}
const broken = (message) => async () => {
  throw new Error(message)
}

class Shop {
  taken() {
    return step('reserve', taken)
  }
  async takenInTheDatabase() {
    await step('insert', broken('Lovelace has this number')).catch(taken)
  }
  broken() {
    return step('pay', broken('No stock for ada@example.com, asked with Bearer abcdefghijklmnop0123456789'))
  }
  async brokenAfterARefusal() {
    await step('reserve again', taken).catch(() => {})
    return step('pay', broken('No stock'))
  }
}
for (const [method, path] of Object.entries({ taken: '/taken', takenInTheDatabase: '/taken/by-the-database', broken: '/broken', brokenAfterARefusal: '/broken/after-a-refusal' })) on(Shop, method, Get(path))
Controller()(Shop)

class Invoices {
  send() {
    return step('upload', taken).catch(() => step('send', broken('The provider refused ada@example.com')))
  }
}
on(Invoices, 'send', VigieJob('invoices.send'))
Injectable()(Invoices)
class App {}
Module({ controllers: [Shop], providers: [Invoices], imports: [VigieModule.forRoot()] })(App)

const app = await NestFactory.create(App, { logger: false })
await app.listen(0, '127.0.0.1')
await app.get(Invoices).send().catch(() => {})
console.log(`port ${app.getHttpServer().address().port}`)
