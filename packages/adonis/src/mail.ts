import type { ApplicationService } from '@adonisjs/core/types'
import { countOf, quietly } from '@vigiejs/sdk/app'
import { note } from './execution.js'

/** What this needs of @adonisjs/mail, which an app may not have. */
type View = { template?: unknown } | undefined
type Compiled = { message: object; views?: { html?: View; text?: View; watch?: View } }
type Mail = { constructor: { name: string }; message?: { nodeMailerMessage?: object } }
export type Mailer = {
  send(mail: unknown, config?: unknown): Promise<unknown>
  sendLater(mail: unknown, config?: unknown): Promise<unknown>
  sendCompiled(mail: Compiled, config?: unknown): Promise<unknown>
}
type MailManager = { use(name?: string): Mailer }

const followed = new WeakSet<object>()
/** What a mail is called in the code that sends it, by its message: the mailer is given only that. */
const names = new WeakMap<object, string>()
const nameIn = (message: Mail['message'], name: string) => void (message?.nodeMailerMessage && name && names.set(message.nodeMailerMessage, name))
const textOf = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

/** Its view, the class it was made by, or the function that writes it: `mail.send(function invoice(message) { … })`. What is in it is never read. */
const templateOf = ({ message, views }: Compiled) => textOf(views?.html?.template) ?? textOf(views?.text?.template) ?? textOf(views?.watch?.template) ?? names.get(message)
/** Why it did not leave, in one word: what a mail server answers often names whom it was for. */
function reasonOf(error: unknown) {
  const { cause, code, name } = (error ?? {}) as { cause?: { code?: unknown }; code?: unknown; name?: unknown }
  return textOf(cause?.code) ?? textOf(code) ?? textOf(name) ?? 'Error'
}

function noteMail(mail: Compiled, durationMs: number, error?: unknown) {
  const template = quietly(() => templateOf(mail))
  const failed = error !== undefined
  note(
    `${template ?? 'An e-mail'} ${failed ? 'not sent' : 'sent'}`,
    ({ emails: before }) => {
      const known = textOf((before as { template?: unknown } | undefined)?.template)
      // The app may have named it before it sent it, and a name it gave is not a second one.
      const named = known && template && known !== template && countOf(before, 'sent') + countOf(before, 'failed') ? 'multiple' : (known ?? template)
      return {
        emails: {
          sent: countOf(before, 'sent') + (failed ? 0 : 1),
          failed: countOf(before, 'failed') + (failed ? 1 : 0),
          durationMs: Math.round(countOf(before, 'durationMs') + durationMs),
          ...(named ? { template: named } : {}),
          ...(failed ? { error: reasonOf(error) } : {}),
        },
      }
    },
    'emails.send',
    failed,
  )
}

/** Every e-mail goes through `sendCompiled`, now or later, whoever queues it. It says nothing when one fails, so it is asked here. */
export function followMailer(mailer: Mailer): Mailer {
  if (followed.has(mailer)) return mailer
  followed.add(mailer)
  const sendCompiled = mailer.sendCompiled.bind(mailer)
  mailer.sendCompiled = async (mail, config) => {
    const started = performance.now()
    try {
      const answer = await sendCompiled(mail, config)
      quietly(() => noteMail(mail, performance.now() - started))
      return answer
    } catch (error) {
      quietly(() => noteMail(mail, performance.now() - started, error ?? new Error()))
      throw error
    }
  }
  for (const method of ['send', 'sendLater'] as const) {
    const original = mailer[method].bind(mailer)
    mailer[method] = (mail, config) => {
      if (typeof mail === 'function') {
        const name = mail.name.replace(/^bound /, '')
        // Its message is made by the mailer, and nobody sees it before the function does.
        return original(name ? (message: Mail['message']) => (quietly(() => nameIn(message, name)), mail(message)) : mail, config)
      }
      quietly(() => {
        const { constructor: made, message } = (mail ?? {}) as Mail
        if (typeof mail === 'object') nameIn(message, made.name)
      })
      return original(mail, config)
    }
  }
  return mailer
}

/**
 * Says what one e-mail is, where it is written in place, when its name is only known there, or a build shortens the names
 * of functions: `mail.send(named('invoice', (message) => { … }))`. One with a view goes by the path of its view.
 */
export const named = <Write extends (...given: never[]) => unknown>(name: string, write: Write): Write => Object.defineProperty(write, 'name', { value: name, configurable: true })

/** Once the app asks for its mailers: one that sends nothing never makes them. */
export function followMail(app: ApplicationService) {
  app.container.resolving('mail.manager' as never, (manager: unknown) => {
    const { use } = manager as MailManager
    ;(manager as MailManager).use = function (this: MailManager, ...name) {
      return followMailer(use.apply(this, name))
    }
  })
}
