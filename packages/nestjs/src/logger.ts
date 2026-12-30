import { connectEvents as connect, openOutlet, secretAddresses } from '@vigiejs/sdk/app'
import type { VigieConfig } from './config.js'

/** Where the events of this app go, and how they are printed. */
export function initVigie(config: VigieConfig) {
  secretAddresses(config.settled.secrets)
  openOutlet({ ...config, release: config.version })
}
export const connectEvents = (config: VigieConfig) => connect({ ...config, release: config.version })

export { flushEvents, flushOutlet as flushVigie } from '@vigiejs/sdk/app'
