import type { ApplicationService } from '@adonisjs/core/types'
import { followCommands, stopCommand } from '../src/commands.js'
import { settled, type VigieConfig } from '../src/define_config.js'
import { atLast, begin, deepStacks, isFollowed, place, PRESS, quietly, readOwnFiles, TURN, weFollow, weShare } from '@vigiejs/sdk/app'
import { answersOf, readDefinitions } from '../src/definitions.js'
import { connectEvents, flushEvents, flushVigie, initVigie } from '../src/logger.js'
import VigieMiddleware, { noteErrors } from '../src/middleware.js'
import { actsOnTasks, lookOnce, recordOutbox, turning, turnsSwitches } from '../src/outbox.js'
import { followMail } from '../src/mail.js'
import { endTraces, leavesInTime } from '../src/leaving.js'
import { pressing } from '../src/press.js'
import { recordQueue } from '../src/queue.js'
import { mountRelay } from '../src/relay.js'
import { sayRequests } from '../src/steps.js'

// Adonis loads this before the routes and the controllers of the app.
readOwnFiles()
deepStacks()

/** Longer than a database takes to answer, and less than an app has to stop. */
const LAST_LOOK_MS = 500

export default class VigieProvider {
  constructor(protected app: ApplicationService) {}

  async boot() {
    const config = this.app.config.get<VigieConfig | undefined>('vigie')
    if (!config) return
    const { ignore } = settled(config)
    // Begun by `start`, unless config/otel.ts says where the traces go. Without Vigie among them they are somebody else's, and nothing of ours is written there.
    const otel = this.app.config.get<{ destinations?: object } | undefined>('otel')
    if (otel || !place().patch) weFollow(otel ? !otel.destinations || 'vigie' in otel.destinations : !isFollowed())
    // Somebody else has them too, and gets what 2.3 gave them. Without a list, they go where the environment says.
    weShare(Boolean(otel) && !(otel!.destinations && Object.keys(otel!.destinations).every((name) => name === 'vigie')))
    // One that config/otel.ts made may send to Vigie, among others.
    if (config.url && !place().patch && (otel || isFollowed())) await quietly(async () => {
      // Few apps have it still. With its own `catch`, an app without it can be compiled into one file.
      const manager = (await import('@adonisjs/otel/manager').catch(() => undefined))?.OtelManager.getInstance()
      if (manager) leavesInTime(manager, config.url!)
    })
    // `start` has said it already, for a process that has it: a library is given once.
    begin(place().patch ? { ...config, follow: {} } : config.url ? config : { ...config, follow: {} })
    VigieMiddleware.ignorePaths = ignore.paths
    VigieMiddleware.user = config.user
    VigieMiddleware.answer = answersOf(config, { ...(turnsSwitches(config) ? { [TURN]: turning(this.app) } : {}), ...(actsOnTasks(config) ? { [PRESS]: pressing(this.app) } : {}) })
    initVigie(config)
    connectEvents(config)
    noteErrors()
    if (place().patch) await sayRequests(this.app)
    recordQueue()
    if (!ignore.mail) followMail(this.app)
    await mountRelay(this.app, config)
    await recordOutbox(this.app)
  }

  /** The definitions import jobs and models, which need an app that has started. */
  async ready() {
    const config = this.app.config.get<VigieConfig | undefined>('vigie')
    if (config) await readDefinitions(config)
  }

  async start() {
    if (this.app.config.get('vigie')) await followCommands(this.app)
  }

  async shutdown() {
    quietly(stopCommand)
    await atLast(() => quietly(() => lookOnce(this.app)), LAST_LOOK_MS)
    await atLast(flushEvents)
    await flushVigie()
    await endTraces()
  }
}
