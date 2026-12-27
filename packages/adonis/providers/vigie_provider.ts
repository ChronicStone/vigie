import type { ApplicationService } from '@adonisjs/core/types'
import type { VigieConfig } from '../src/define_config.js'
import { briefly, deepStacks, isFollowed, PRESS, quietly, readOwnFiles, TURN, weFollow } from '@vigiejs/sdk/app'
import { answersOf, readDefinitions } from '../src/definitions.js'
import { connectEvents, flushEvents } from '../src/events.js'
import { flushVigie, initVigie } from '../src/logger.js'
import VigieMiddleware, { noteErrors } from '../src/middleware.js'
import { actsOnTasks, lookOnce, recordOutbox, turning, turnsSwitches } from '../src/outbox.js'
import { pressing } from '../src/press.js'
import { recordQueue } from '../src/queue.js'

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
    // The official package registers, and config/otel.ts says where to. Without Vigie among them the traces are somebody else's, and nothing of ours is written there.
    const otel = this.app.config.get<{ destinations?: object } | undefined>('otel')
    weFollow(otel ? !otel.destinations || 'vigie' in otel.destinations : !isFollowed())
    VigieMiddleware.ignorePaths = config.ignorePaths ?? []
    VigieMiddleware.answer = answersOf(config, { ...(turnsSwitches(config) ? { [TURN]: turning(this.app) } : {}), ...(actsOnTasks(config) ? { [PRESS]: pressing(this.app) } : {}) })
    initVigie(config)
    connectEvents(config)
    noteErrors()
    recordQueue()
    await recordOutbox(this.app)
  }

  /** The definitions import jobs and models, which need an app that has started. */
  async ready() {
    const config = this.app.config.get<VigieConfig | undefined>('vigie')
    if (config) await readDefinitions(config)
  }

  async shutdown() {
    await briefly(quietly(() => lookOnce(this.app)), LAST_LOOK_MS)
    await briefly(flushEvents())
    await flushVigie()
  }
}
