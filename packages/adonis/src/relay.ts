import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ApplicationService } from '@adonisjs/core/types'
import { answeringNodeWith, ofPages, ofReleases } from '@vigiejs/sdk/app'
import type { VigieConfig } from './define_config.js'

const under = (path: string) => `/${path.replace(/^\/+|\/+$/g, '')}/`
/** The addresses of `relay` in `config/vigie.ts`. What comes there is for Vigie, and is no request of the app. */
export const relayPaths = ({ relay }: VigieConfig) => (relay ? [relay.path, relay.releases].flatMap((path) => (path ? [under(path)] : [])) : [])

type Handle = (req: IncomingMessage, res: ServerResponse) => unknown
/**
 * Before every middleware of the app: its CORS would answer the browser in its place, and its body parser would read what
 * is only passed on. Who sends is asked of Adonis, which knows the proxies it may believe.
 */
export async function mountRelay(app: ApplicationService, config: VigieConfig) {
  if (!config.relay) return
  const { path, releases, ...rules } = config.relay
  const server = await app.container.make('server')
  const ipOf = (req: object) => server.createRequest(req as IncomingMessage, undefined as never).ip()
  const inside = { advice: 'Say which proxies stand in front of this app: trustProxy, in the http of config/app.ts.' }
  const answers: [string, Handle][] = [[under(path), answeringNodeWith(ofPages({ ...rules, url: config.url }, inside), ipOf) as unknown as Handle]]
  if (releases) answers.unshift([under(releases), answeringNodeWith(ofReleases({ url: config.url }, inside), ipOf) as unknown as Handle])
  const handle = server.handle.bind(server) as Handle
  server.handle = ((req: IncomingMessage, res: ServerResponse) => {
    const mine = answers.find(([start]) => req.url?.startsWith(start))
    return mine ? mine[1](req, res) : handle(req, res)
  }) as typeof server.handle
}
