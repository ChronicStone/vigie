import { answeringNode, reading, want, whyOf, type Answers } from '@vigiejs/sdk/app'
import type { VigieConfig } from './config.js'

/** A mistake in them never stops the app. */
export async function readDefinitions({ definitions }: VigieConfig) {
  if (!definitions) return
  try {
    const { wanted, problems } = await reading(definitions)
    want(wanted)
    for (const { at, says } of problems) console.warn(`[vigie] ${at}: ${says}`)
  } catch (error) {
    console.warn(`[vigie] The definitions cannot be read, so nothing they name is sent. ${whyOf(error)}`)
  }
}

/** Answers your Vigie, when the app has its key, and has definitions or allows something. Otherwise the address does not exist. */
export function answersOf({ answers, definitions, environment }: VigieConfig, own: Answers['own'] = {}) {
  return answers && (definitions || Object.keys(own).length) ? answeringNode({ key: answers, environment, definitions, own }) : undefined
}
