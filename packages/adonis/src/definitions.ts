import { answeringNode, fromEnv, reading, type Answers, want, whyOf } from '@vigiejs/sdk/app'
import { settled, type VigieConfig } from './define_config.js'

/** Reads them once the app has started: they import its jobs and models. A mistake in them never stops the app. */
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
export function answersOf(config: VigieConfig, own: Answers['own'] = {}) {
  const { answers = fromEnv().answers, definitions } = config
  const { environment } = settled(config)
  return answers && (definitions || Object.keys(own).length) ? answeringNode({ key: answers, environment, definitions, own }) : undefined
}
