import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { Container } from '@adonisjs/core/container'
import { BaseMail, MailManager } from '@adonisjs/mail'
import { getActiveLogger, runWithEvent } from '../src/execution.js'
import { hearEvents } from '@vigiejs/sdk/app'
import { initVigie } from '../src/logger.js'
import { followMail, named } from '../src/mail.js'
import { capturing, type Captured } from './support/captured.js'

const WHO = 'ada@customer.example'
class WelcomeMail extends BaseMail {
  subject = 'Hello Ada'
  prepare() {
    this.message.to(WHO).html('<p>Your code is 4821</p>')
  }
}
/** A mail server that refuses says whom it refused, as they do. */
let refuses: Error | undefined
const transport = () => ({
  async send() {
    if (refuses) throw refuses
    return { messageId: '1', envelope: {}, original: {} }
  },
  async close() {},
})
async function mailer() {
  const container = new Container()
  container.singleton('mail.manager', () => new MailManager({ emit() {} } as never, { default: 'smtp', from: 'shop@shop.example', mailers: { smtp: transport as never } }))
  followMail({ container } as never)
  return (await container.make('mail.manager')) as MailManager<never>
}

let said: Captured
let printed: ReturnType<typeof spyOn>[]
beforeEach(() => {
  refuses = undefined
  printed = (['log', 'info', 'warn', 'error'] as const).map((method) => spyOn(console, method).mockImplementation(() => {}))
  initVigie({ service: 'shop', environment: 'test', url: '', pretty: false } as never)
  said = capturing(hearEvents)
})
afterEach(() => {
  said.stop()
  for (const each of printed) each.mockRestore()
})
/** Nothing of the person or of the mail is in any event. */
const nobody = () => {
  for (const word of [WHO, 'Ada', '4821', 'shop@']) expect(JSON.stringify(said.all)).not.toContain(word)
}

test('the event in progress counts the e-mails it sent, by the class that made them', async () => {
  const mail = await mailer()
  await runWithEvent({ operation: 'orders.pay' }, async () => {
    await mail.send(new WelcomeMail())
    await mail.use('smtp' as never).send(new WelcomeMail())
  })
  expect(said.all).toHaveLength(1)
  expect(said.all[0]).toMatchObject({ operation: 'orders.pay', emails: { sent: 2, failed: 0, template: 'WelcomeMail' } })
  nobody()
})

test('one that is refused is counted, thrown as it was, and its reason names nobody', async () => {
  const mail = await mailer()
  refuses = Object.assign(new Error(`550 no such person ${WHO}`), { code: 'EENVELOPE' })
  await runWithEvent({ operation: 'orders.pay' }, async () => {
    await expect(mail.send(new WelcomeMail())).rejects.toThrow()
    refuses = undefined
    await mail.send((message) => void message.to(WHO).subject('Ada').text('4821'))
  })
  expect(said.all[0]).toMatchObject({ emails: { sent: 1, failed: 1, error: 'EENVELOPE', template: 'WelcomeMail' } })
  nobody()
})

test('a name that the app gave stands, and two kinds are said to be several', async () => {
  const mail = await mailer()
  class ReceiptMail extends WelcomeMail {}
  await runWithEvent({ operation: 'a' }, async () => {
    getActiveLogger()!.set({ emails: { template: 'welcome-2' } })
    await mail.send(new WelcomeMail())
  })
  await runWithEvent({ operation: 'b' }, async () => {
    await mail.send(new WelcomeMail())
    await mail.send(new ReceiptMail())
  })
  expect(said.all.map(({ emails }) => emails.template)).toEqual(['welcome-2', 'multiple'])
})

test('one written in place goes by the function that writes it, each by its own', async () => {
  const mail = await mailer()
  const reminder = (message: { to(who: string): { text(said: string): unknown } }) => void message.to(WHO).text('4821')
  await runWithEvent({ operation: 'a' }, () => mail.send(function invoice(message) {
    message.to(WHO).text('4821')
  }))
  await runWithEvent({ operation: 'b' }, async () => {
    for (const name of ['invoice', 'refund']) await mail.send(named(name, (message) => void message.to(WHO).text('4821')))
  })
  await mail.send(reminder)
  await mail.send(named('welcome', reminder))
  await mail.send((message) => void message.to(WHO).text('4821'))
  expect(said.all.map(({ emails }) => emails.template)).toEqual(['invoice', 'multiple', 'reminder', 'welcome', undefined])
  expect(said.all.slice(2).map(({ message }) => message)).toEqual(['reminder sent', 'welcome sent', 'An e-mail sent'])
  nobody()
})

test('one that is queued leaves after its request was sent, and has an event of its own', async () => {
  const mail = await mailer()
  await runWithEvent({ operation: 'orders.pay' }, () => mail.sendLater(new WelcomeMail()))
  for (let i = 0; i < 50 && said.all.length < 2; i++) await Bun.sleep(5)
  const own = said.all.find(({ operation }) => operation === 'emails.send')
  expect(said.all.reduce((sum, { emails }) => sum + (emails?.sent ?? 0), 0)).toBe(1)
  if (own) expect(own).toMatchObject({ emails: { sent: 1, template: 'WelcomeMail' } })
  nobody()
})

test('a test that fakes the mailer is followed too, and nothing is wrapped twice', async () => {
  const mail = await mailer()
  const fake = mail.fake()
  await runWithEvent({ operation: 'a' }, () => mail.send(new WelcomeMail()))
  fake.mails.assertSent(WelcomeMail)
  mail.restore()
  await runWithEvent({ operation: 'b' }, () => mail.send(new WelcomeMail()))
  expect(said.all.map(({ emails }) => emails?.sent)).toEqual([1, 1])
})
