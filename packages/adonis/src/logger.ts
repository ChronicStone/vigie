import { connectEvents as connect, joinWith, openOutlet, secretAddresses } from '@vigiejs/sdk/app'
import { settled, type VigieConfig } from './define_config.js'
import { joined } from './runs.js'

/** Where the events of this app go, and how they are printed. */
export function initVigie(config: VigieConfig) {
  const { service, environment, release, secrets } = settled(config)
  secretAddresses(secrets)
  joinWith(joined)
  openOutlet({ ...config, service, environment, release } as Parameters<typeof openOutlet>[0])
}
export const connectEvents = (config: VigieConfig) => connect({ ...config, ...settled(config) })

export { flushEvents, flushOutlet as flushVigie } from '@vigiejs/sdk/app'
