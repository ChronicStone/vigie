import type { ApplicationService } from '@adonisjs/core/types'
import { type Host, isIgnoredCommand, isOver, logOf, place, quietly } from '@vigiejs/sdk/app'
import { host } from './execution.js'

/** What this needs of a command of Ace. */
export type Command = {
  constructor: { commandName?: string; options?: { staysAlive?: boolean } }
  parsed?: { flags?: Record<string, unknown> }
  exec(): Promise<unknown>
  terminate?(): Promise<void>
  error?: unknown
  exitCode?: number
}
export type Kernel = { executing(callback: (command: Command, isMain: boolean) => void): unknown }

type Run = { scope: ReturnType<Host['run']>; command: Command }
/** The one that runs, for a process that is stopped in the middle of it. */
let running: Run | undefined

const nameOf = ({ constructor: { commandName } }: Command) => commandName ?? 'unknown'
/** Which flags it was given. What they were set to, and its arguments, can be a secret or the address of a person. */
const flagsOf = ({ parsed }: Command) => Object.keys(parsed?.flags ?? {}).map((flag) => `--${flag}`).join(' ')

function begin(command: Command): Run {
  const scope = host.run({ name: nameOf(command), is: 'command' })
  logOf(scope)?.set({ command: { args: flagsOf(command) } })
  return (running = { scope, command })
}

/** `stopped`: the process leaves, and the command had not ended. */
function end(run: Run, thrown?: { error: unknown }, stopped = false) {
  if (running === run) running = undefined
  const { scope, command } = run
  const log = logOf(scope)
  if (!log || isOver(log)) return
  const error = thrown ? thrown.error : command.error
  const exitCode = thrown ? command.exitCode || 1 : (command.exitCode ?? 0)
  const failed = !stopped && (Boolean(error) || exitCode !== 0)
  log.set({ message: `${nameOf(command)} ${stopped ? 'was stopped' : failed ? `failed with ${exitCode}` : 'ended'}`, ...(stopped ? { outcome: 'aborted' } : { command: { exitCode } }) })
  if (failed) scope.failed(error || undefined)
  else scope.done()
}

/** The command that was asked for has one event. Those that it runs itself are part of it. */
export function followKernel(kernel: Kernel) {
  kernel.executing((command, isMain) => {
    // It prints its result, which is no line of the app. One that stays, such as a worker, has none.
    if (isMain) place().isCommand = !command.constructor.options?.staysAlive
    if (!isMain || isIgnoredCommand(nameOf(command))) return
    const execute = command.exec.bind(command)
    command.exec = async () => {
      const run = quietly(() => begin(command))
      if (!run) return execute()
      // It asks the process to leave because it is done, which is not to be stopped.
      const leave = command.terminate?.bind(command)
      if (leave)
        command.terminate = () => {
          quietly(() => end(run))
          return leave()
        }
      // One that stays, such as a worker, is over once it has started: what it does from then on is not this command.
      const within = <T>(work: () => T) => (command.constructor.options?.staysAlive ? (run.scope.within(() => {}), work()) : run.scope.within(work))
      try {
        const result = await within(execute)
        quietly(() => end(run))
        return result
      } catch (error) {
        quietly(() => end(run, { error }))
        throw error
      }
    }
  })
}

/** Said before the process leaves: a deploy stops a command, and its event would be lost with what it did. */
export const stopCommand = () => void (running && end(running, undefined, true))

/** Only a process that runs a command has one: a server that calls a command does it for a request. */
export async function followCommands(app: ApplicationService) {
  if (app.getEnvironment() === 'console') followKernel((await app.container.make('ace')) as unknown as Kernel)
}
