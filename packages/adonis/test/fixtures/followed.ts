/** The real mailer and the real Ace of Adonis, followed. Run by followed.test.ts under each runtime, and says what it heard as JSON. */
import { BaseCommand, Kernel, ListLoader } from '@adonisjs/core/ace'
import { Container } from '@adonisjs/core/container'
import { BaseMail, MailManager } from '@adonisjs/mail'
import { followKernel } from '../../src/commands.js'
import { hearEvents } from '@vigiejs/sdk/app'
import { initVigie } from '../../src/logger.js'
import { followMail } from '../../src/mail.js'
import { capturing } from '../support/captured.js'

const print = console.log
for (const method of ['log', 'info', 'warn', 'error'] as const) console[method] = () => {}
initVigie({ service: 'shop', environment: 'test', url: '', pretty: false } as never)
const said = capturing(hearEvents)

let refuses = false
const transport = () => ({
  async send() {
    if (refuses) throw Object.assign(new Error('550 no such person ada@customer.example'), { code: 'EENVELOPE' })
    return { messageId: '1', envelope: {}, original: {} }
  },
  async close() {},
})
const container = new Container()
container.singleton('mail.manager', () => new MailManager({ emit() {} } as never, { default: 'smtp', from: 'shop@shop.example', mailers: { smtp: transport as never } }))
followMail({ container } as never)

class WelcomeMail extends BaseMail {
  subject = 'Hello Ada'
  prepare() {
    this.message.to('ada@customer.example').text('4821')
  }
}
class Greet extends BaseCommand {
  static commandName = 'people:greet'
  async run() {
    const mail = (await container.make('mail.manager')) as MailManager<never>
    await mail.send(new WelcomeMail())
    refuses = true
    await mail.send(new WelcomeMail()).catch(() => {})
  }
}
Greet.defineFlag('token', { type: 'string' })
class Breaks extends BaseCommand {
  static commandName = 'breaks'
  async run() {
    throw new Error('no such file')
  }
}
for (const argv of [['people:greet', '--token=SECRET'], ['breaks']]) {
  const kernel = new Kernel({ container } as never)
  kernel.addLoader(new ListLoader([Greet, Breaks]))
  followKernel(kernel as never)
  await kernel.handle(argv)
}
print(`HEARD ${JSON.stringify(said.all)}`)
process.exit(0)
