import { answeringNode, NOTHING, reading, type Answers, type Wanted } from '@vigiejs/sdk/app'
import type { VigieConfig } from './define_config.js'

/** What the definitions of this app ask for. Until they are read, nothing more than usual is sent. */
let wanted: Wanted = NOTHING

export const payloadOf = (job: string, payload: unknown) => wanted.payload(job, payload)
/** Which order, which customer: what this run is about, when the definitions say how to know. */
export const keyOf = (job: string, payload: unknown) => wanted.key(job, payload)
export const paramsOf = (names: readonly (string | undefined)[], params: unknown) => wanted.params(names, params)
/** Of what was sent to a route, the fields that the definitions name, and nothing else. */
export const bodyOf = (names: readonly (string | undefined)[], body: unknown) => wanted.body(names, body)

const namesOf = (error: Error) => [error.name === 'Error' ? error.constructor.name : error.name, 'code' in error && typeof error.code === 'string' ? error.code : undefined] as const

/** An error as definitions know it: by its class, with the fields they speak of. */
export function errorOf(error: unknown) {
  if (!(error instanceof Error)) return undefined
  const [name] = namesOf(error)
  const fields = wanted.error(namesOf(error), error)
  return fields || name !== error.name ? { ...fields, name } : undefined
}

/** Whether the definitions speak of this error. */
export const isKnown = (error: unknown) => error instanceof Error && wanted.knows(namesOf(error))

/** Reads them once the app has started: they import its jobs and models. A mistake in them never stops the app. */
export async function readDefinitions({ definitions }: VigieConfig) {
  if (!definitions) return
  try {
    const read = await reading(definitions)
    wanted = read.wanted
    for (const { at, says } of read.problems) console.warn(`[vigie] ${at}: ${says}`)
  } catch (error) {
    console.warn(`[vigie] The definitions cannot be read, so nothing they name is sent. ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Answers your Vigie, when the app has its key, and has definitions or allows something. Otherwise the address does not exist. */
export function answersOf({ answers = process.env.VIGIE_ANSWERS, definitions, environment }: VigieConfig, own: Answers['own'] = {}) {
  return answers && (definitions || Object.keys(own).length) ? answeringNode({ key: answers, environment, definitions, own }) : undefined
}
