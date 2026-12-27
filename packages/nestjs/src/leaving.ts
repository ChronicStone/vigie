import type { Agent } from 'node:http'
import { briefly } from '@vigiejs/sdk/app'

/**
 * evlog, which sends the lines, listens too once it has one to send, and also leaves the end of the app to whoever else
 * listens. Taken for the app, each would wait for the other and the app would never end.
 */
const evlogListens = () => Boolean((globalThis as Record<symbol, { installed?: boolean } | undefined>)[Symbol.for('evlog.drains.v2')]?.installed)

type App = Pick<NodeJS.Process, 'listenerCount' | 'pid'> & { once(event: 'SIGTERM' | 'beforeExit', run: () => void): unknown; kill(pid: number, signal: string): unknown }

/**
 * Sends the last traces on the way out. Listening to SIGTERM cancels Node's own exit, so the signal is sent again, unless
 * the app listens too: then it closes by itself, answers what is in flight first, and a second signal would cut that short.
 */
export function sendBeforeLeaving(send: () => Promise<unknown>, giveUp: () => void = () => {}, app: App = process): void {
  const leave = async () => void ((await briefly(send())) || giveUp())
  app.once('SIGTERM', () => {
    const closesItself = app.listenerCount('SIGTERM') > (evlogListens() ? 1 : 0)
    void leave().then(() => void (closesItself || app.kill(app.pid, 'SIGTERM')))
  })
  app.once('beforeExit', () => void leave())
}

/**
 * The connections the traces and the metrics leave by. An open request keeps Node running, and OpenTelemetry waits ten
 * seconds for its answer: as long as Docker gives the whole app. So they can be cut, and then nothing opens one again.
 */
export function connections() {
  const agents: Agent[] = []
  const cut = () => new Error('Vigie did not answer, and the app is leaving.')
  return {
    async open(protocol: string): Promise<Agent> {
      // Loaded here and not above: OpenTelemetry has to be the first to touch node:http.
      const { Agent } = protocol === 'https:' ? await import('node:https') : await import('node:http')
      const agent = new Agent({ keepAlive: true })
      agents.push(agent)
      return agent
    },
    cut() {
      for (const agent of agents) {
        // An error without a code is one that OpenTelemetry does not try again after.
        agent.createConnection = (_, done) => void done?.(cut(), undefined as never)
        for (const socket of Object.values(agent.sockets).flat()) socket?.destroy(cut())
      }
    },
  }
}
