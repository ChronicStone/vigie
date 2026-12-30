import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { BaseCommand, Kernel, ListLoader } from '@adonisjs/core/ace'
import { Container } from '@adonisjs/core/container'
import { hearEvents, place } from '@vigiejs/sdk/app'
import { followKernel, stopCommand } from '../src/commands.js'
import { getActiveLogger } from '../src/execution.js'
import { initVigie } from '../src/logger.js'
import { capturing, type Captured } from './support/captured.js'

class Import extends BaseCommand {
  static commandName = 'prices:import'
  async run() {
    getActiveLogger()!.set({ prices: { updated: 3 } })
    await this.kernel.exec('cache:clear', [])
  }
}
Import.defineArgument('file', { type: 'string' })
Import.defineFlag('token', { type: 'string' })
Import.defineFlag('dry', { type: 'boolean' })
class Clear extends BaseCommand {
  static commandName = 'cache:clear'
  async run() {}
}
class Breaks extends BaseCommand {
  static commandName = 'breaks'
  async run() {
    throw new Error('no such file')
  }
}
class Refuses extends BaseCommand {
  static commandName = 'refuses'
  async run() {
    this.exitCode = 3
  }
}
let within: unknown = 'not run'
class Work extends BaseCommand {
  static commandName = 'work'
  static options = { staysAlive: true }
  async run() {
    within = getActiveLogger()
  }
}
class Leaves extends BaseCommand {
  static commandName = 'leaves'
  async run() {
    await this.terminate()
  }
}
let release: () => void
class Slow extends BaseCommand {
  static commandName = 'slow'
  run() {
    return new Promise<void>((resolve) => (release = resolve))
  }
}

async function run(...argv: string[]) {
  const kernel = new Kernel({ container: new Container(), terminate: async () => stopCommand() } as never)
  kernel.addLoader(new ListLoader([Import, Clear, Breaks, Refuses, Work, Leaves, Slow]))
  followKernel(kernel as never)
  await kernel.handle(argv)
  return kernel
}

let said: Captured
let printed: ReturnType<typeof spyOn>[]
beforeEach(() => {
  printed = (['log', 'info', 'warn', 'error'] as const).map((method) => spyOn(console, method).mockImplementation(() => {}))
  initVigie({ service: 'shop', environment: 'test', url: '', pretty: false } as never)
  said = capturing(hearEvents)
})
afterEach(() => {
  said.stop()
  for (const each of printed) each.mockRestore()
})

test('a command has one event, with what it did and the commands it ran itself', async () => {
  const { exitCode } = await run('prices:import', 'ada@customer.example.csv', '--token=SECRET', '--dry')
  expect(exitCode).toBe(0)
  expect(said.all).toHaveLength(1)
  expect(said.commands[0]).toMatchObject({ operation: 'command.run', message: 'prices:import ended', outcome: 'succeeded', level: 'info', prices: { updated: 3 }, command: { name: 'prices:import', exitCode: 0 } })
  expect(said.commands[0]!.command.args.split(' ').sort()).toEqual(['--dry', '--token'])
  for (const gone of ['SECRET', 'customer.example']) expect(JSON.stringify(said.all)).not.toContain(gone)
})

test('one that throws and one that leaves with a code have failed', async () => {
  expect((await run('breaks')).exitCode).toBe(1)
  expect((await run('refuses')).exitCode).toBe(3)
  expect(said.commands).toMatchObject([
    { level: 'error', outcome: 'failed', message: 'breaks failed with 1', command: { exitCode: 1 }, error: { message: 'no such file' } },
    { level: 'error', outcome: 'failed', message: 'refuses failed with 3', command: { exitCode: 3 } },
  ])
})

test('what a worker does once it has started is not its command', async () => {
  await run('work')
  expect(within).toBeUndefined()
  expect(said.commands).toMatchObject([{ outcome: 'succeeded', command: { name: 'work' } }])
})

test('one that is stopped in the middle is said once', async () => {
  const running = run('slow')
  while (!release) await Bun.sleep(1)
  stopCommand()
  release()
  await running
  stopCommand()
  expect(said.all).toHaveLength(1)
  expect(said.commands[0]).toMatchObject({ outcome: 'aborted', message: 'slow was stopped', command: { name: 'slow' } })
  expect(said.commands[0]!.command.exitCode).toBeUndefined()
})

test('one that asks the process to leave has ended, it was not stopped', async () => {
  await run('leaves')
  expect(said.all).toMatchObject([{ outcome: 'succeeded', message: 'leaves ended' }])
})

test('what it prints is its result, unless it stays', async () => {
  await run('cache:clear')
  expect(place().isCommand).toBe(true)
  await run('work')
  expect(place().isCommand).toBe(false)
})
