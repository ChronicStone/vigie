import { ConsoleLogger } from '@nestjs/common'
import { place, quietly, sendsLines, unheard, written, wrote } from '@vigiejs/sdk/app'

type Print = (messages: unknown[], context?: string, level?: string, to?: 'stdout' | 'stderr', stack?: unknown, params?: Record<string, unknown>) => void
type Called = (this: unknown, ...given: unknown[]) => unknown
/** The last ones to write a line. An app that puts its own in their place takes something out there. */
const WRITERS = ['formatMessage', 'stringifyMessage', 'getJsonLogObject', 'stringifyJsonLogObject', 'printAsJson'] as const
type Writers = Partial<Record<(typeof WRITERS)[number], Called>>
type Printer = Writers & { printMessages: Print; resolveMessage?(message: unknown): unknown; redactor?: unknown; redact?(value: unknown): unknown }
const FOLLOWED = Symbol.for('vigie.lines')
const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype

/** `Error: No stock\n    at …`, as Nest gives it beside the message. */
const errorIn = (stack: unknown, message: unknown) => (typeof stack === 'string' && stack.includes('\n') ? { type: /^([\w$.]+)(?::|\n)/.exec(stack)?.[1] ?? 'Error', message: /^[\w$.]+: ([^\n]*)/.exec(stack)?.[1] ?? message, stack } : undefined)

/** What the writers of the app make of a line, while `print` runs. Nothing, where they are those of Nest. */
function shownBy(printer: Printer, nests: Writers, print: () => void): string[] | undefined {
  if (WRITERS.every((name) => printer[name] === nests[name])) return void print()
  const shown: string[] = []
  // Of a line of JSON, its object: `inspect` may still cut it.
  const of = ['formatMessage', 'getJsonLogObject', 'stringifyJsonLogObject'] as const
  const before = of.map((name) => [name, Object.getOwnPropertyDescriptor(printer, name), printer[name]] as const)
  const isText = typeof printer.stringifyJsonLogObject === 'function' && printer.stringifyJsonLogObject !== nests.stringifyJsonLogObject
  for (const [name, , make] of before) {
    if (!make) continue
    printer[name] = function (...given) {
      const made = make.apply(this, given)
      if (name !== 'getJsonLogObject' || !isText) shown.push(typeof made === 'string' ? made : written(made))
      return made
    }
  }
  try {
    print()
  } finally {
    for (const [name, own] of before) {
      if (own) Object.defineProperty(printer, name, own)
      else delete printer[name]
    }
  }
  return shown
}

/**
 * What `new Logger('Orders').log('paid')` prints, with its class. All of Nest writes there, unless the app puts a logger of its
 * own in its place: pino and winston are heard by the SDK. It comes after the levels of the app.
 */
export function followLines() {
  place().hasClasses = true
  const own = ConsoleLogger.prototype as unknown as Printer & { [FOLLOWED]?: boolean }
  if (typeof own.printMessages !== 'function' || own[FOLLOWED]) return
  own[FOLLOWED] = true
  const { printMessages } = own
  const nests: Writers = Object.fromEntries(WRITERS.map((name) => [name, (own as Writers)[name]]))
  own.printMessages = function (this: Printer, messages, context, level, to, stack, params) {
    if (!sendsLines()) return printMessages.call(this, messages, context, level, to, stack, params)
    // A message may be a function, which is asked once.
    const said = this.resolveMessage ? messages.map((message) => this.resolveMessage!(message)) : messages
    const lines = shownBy(this, nests, () => unheard(() => printMessages.call(this, said, context, level, to, stack, params)))
    quietly(() => {
      const print = lines?.join('\n')
      const shown = (value: unknown) => (this.redactor && this.redact ? this.redact(value) : value)
      const more = shown(params)
      said.forEach((one, index) => {
        const message = shown(one)
        const error = message instanceof Error ? message : index === 0 ? errorIn(stack, message) : undefined
        const fields = { ...(isFields(message) ? message : {}), ...(isFields(more) ? more : {}) }
        const words = message instanceof Error ? message.message : isFields(message) ? message.message : message
        wrote({
          printed: [{ text: written({ ...fields, ...(words !== undefined && { message: words }), ...(error && { err: error }) }), ...(print !== undefined && { shown: print }) }],
          level: level ?? 'log',
          given: words,
          name: context || undefined,
          isBroken: Boolean(error),
        })
      })
    })
  }
}
