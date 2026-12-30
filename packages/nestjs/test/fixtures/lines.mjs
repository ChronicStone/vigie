/** A shop on Nest that writes with Nest's own logger, or with nestjs-pino in its place. Run by lines.test.ts. */
import '@vigiejs/nestjs/register'
import 'reflect-metadata'
import { ConflictException, ConsoleLogger, Controller, Get, Injectable, Logger, Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { VigieJob, VigieModule } from '@vigiejs/nestjs'
import { Logger as PinoLogger, LoggerModule } from 'nestjs-pino'

const isPino = process.argv[2] === 'pino'
/** What a decorator does, for a file that no compiler reads. */
const on = (type, method, decorator) => {
  const own = Object.getOwnPropertyDescriptor(type.prototype, method)
  Object.defineProperty(type.prototype, method, decorator(type.prototype, method, own) ?? own)
}
class Orders {
  logger = new Logger('Orders')
  pay() {
    // Each as its own documentation says.
    if (isPino) this.logger.log({ order: 7 }, 'paid')
    else this.logger.log('paid', { order: 7 })
    this.logger.debug('hidden by its level')
    return 'ok'
  }
  taken() {
    this.logger.warn('Ada Lovelace has this number')
    throw new ConflictException('Ada Lovelace has this number')
  }
  broken() {
    throw new Error('No stock')
  }
  health() {
    this.logger.log('from the health check')
    return 'ok'
  }
}
for (const path of ['pay', 'taken', 'broken', 'health']) on(Orders, path, Get(`/${path}`))
Controller()(Orders)
class Receipts {
  async print() {
    new Logger('Receipts').log('printing')
  }
}
on(Receipts, 'print', VigieJob('receipts.print'))
Injectable()(Receipts)
/** Each way that Nest gives to change what is printed. */
const hide = (text) => text.replace(/raw-\w+/g, '***')
class InText extends ConsoleLogger {
  formatMessage(...of) {
    return hide(super.formatMessage(...of))
  }
}
class InObject extends ConsoleLogger {
  getJsonLogObject(...of) {
    const { params, message, ...line } = super.getJsonLogObject(...of)
    return { ...line, message: typeof message === 'string' ? hide(message) : message, params: { ...params, card: '***' } }
  }
}
class InJson extends ConsoleLogger {
  stringifyJsonLogObject(line) {
    return hide(super.stringifyJsonLogObject(line))
  }
}
class Before extends ConsoleLogger {
  printMessages(messages, ...rest) {
    super.printMessages(messages.map((one) => (typeof one === 'string' ? hide(one) : one)), ...rest.slice(0, 4), { order: 7 })
  }
}
const MASKS = { InText: new InText(), InObject: new InObject({ json: true }), InJson: new InJson({ json: true, colors: false }), Before: new Before(), Redact: new ConsoleLogger({ redact: ['card', 'buyer.name'] }) }
class App {}
Module({ controllers: [Orders], providers: [Receipts], imports: [...(isPino ? [LoggerModule.forRoot({ pinoHttp: { level: 'info' } })] : []), VigieModule.forRoot({ ignore: { paths: ['/health'] }, ...(process.env.NO_LINES && { follow: { logs: false } }) })] })(App)

const app = await NestFactory.create(App, isPino ? { bufferLogs: true } : { logger: ['log', 'warn', 'error', 'fatal'] })
if (isPino) app.useLogger(app.get(PinoLogger))
await app.listen(0, '127.0.0.1')
new Logger('Start').log('open')
const { port } = app.getHttpServer().address()
for (const path of ['pay', 'taken', 'broken', 'health']) await fetch(`http://127.0.0.1:${port}/${path}`, { headers: { cookie: 'session=8f2c11d0' } })
await app.get(Receipts).print()
if (!isPino) for (const [name, logger] of Object.entries(MASKS)) {
  logger.setContext(name)
  logger.log(name === 'Redact' ? 'sold' : 'sold with raw-card', { order: 7, card: 'raw-card' })
  if (name !== 'Redact') logger.error(name === 'InText' || name === 'InJson' ? new Error('raw-words') : 'no stock')
}
await new Promise((done) => setTimeout(done, 300))
if (process.env.STOPS) {
  app.enableShutdownHooks()
  console.log('TOLD')
  process.kill(process.pid, 'SIGTERM')
} else {
  await app.close()
  process.exit()
}
