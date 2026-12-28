/** A block of code in the inks of the app, by the app's own grammars. It is read when the page is made: the browser gets the words and their inks, never a grammar. */
import { CODE, type Inks, readerBy, readerOf, type Reader } from '../../../web/src/kit/highlighter.ts'
import { readLog, readSearch } from '../../../web/src/kit/log.ts'
import { readName } from '../../../web/src/kit/names.ts'
import type { Piece } from '../../../web/src/kit/reading.ts'
import { inked, readHttp } from './read.ts'

const byLine = (read: (line: string) => Piece[]): Reader => (code) => code.split('\n').map(read)
/** What a program prints: a line of log, and the files and the variables it names. */
const NAMED = /(?<=^|\s)(\S*\w\.[a-z]\w*(?::\d+)*|[A-Z][A-Z\d_]+=\S+)(?=[,.]?(?:\s|$))/
const readNamed = (text: string): readonly Piece[] => {
  const [, variable = '', value = ''] = /^([A-Z][A-Z\d_]+)(=.+)$/.exec(text) ?? []
  return variable ? [{ text: variable, ink: 'shell-option' }, { text: value, ink: 'shell-rest' }] : (readName(text) ?? [{ text }])
}
const printed = byLine((line) => line.split(NAMED).flatMap((part, i) => (i % 2 ? readNamed(part) : readLog(part))))
/** A section of HAProxy, then its settings, each a name and what it is set to. */
const readHaproxy = byLine((line) => {
  const [, space = '', name = '', rest = ''] = /^(\s*)(\S*)(.*)$/.exec(line) ?? []
  return [{ text: space }, { text: name, ink: space ? 'shell-option' : 'code-keyword' }, { text: rest, ink: 'shell-rest' }]
})
/** Keys and their values, as in JSON. */
const DATA: Inks = [
  ['json-mark', ['punctuation', 'keyword.operator']],
  ['json-string', ['string', 'punctuation.definition.string']],
  ['json-number', ['constant.numeric']],
  ['json-literal', ['constant.language']],
  ['json-key', ['entity.name.tag.yaml']],
  ['code-comment', ['comment', 'punctuation.definition.comment']],
]
const other = (name: string, grammar: Parameters<typeof readerBy>[1], inks = CODE) => () => readerBy(name, grammar, inks, 'code-variable')

/** Those of the app, and those only the docs show. A function: what nobody calls stays out of the browser's script. */
const readers = (): Record<string, () => Reader | Promise<Reader>> => ({
  ts: () => readerOf('ts'),
  js: () => readerOf('ts'),
  json: () => readerOf('json'),
  sql: () => readerOf('sql'),
  bash: () => readerOf('bash'),
  sh: () => readerOf('bash'),
  dotenv: () => readerOf('env'),
  http: () => byLine(readHttp),
  ini: () => printed,
  text: () => printed,
  search: () => byLine((line) => readSearch(line)),
  python: other('python', () => import('@shikijs/langs/python')),
  go: other('go', () => import('@shikijs/langs/go')),
  yaml: other('yaml', () => import('@shikijs/langs/yaml'), DATA),
  html: other('html', () => import('@shikijs/langs/html'), [...CODE, ['code-keyword', ['entity.name.tag']], ['code-type', ['entity.other.attribute-name']]]),
  md: () => printed,
  nginx: other('nginx', () => import('@shikijs/langs/nginx')),
  haproxy: () => readHaproxy,
  dockerfile: other('docker', () => import('@shikijs/langs/docker')),
})
const known = new Map<string, Promise<Reader>>()
export async function readCode(text: string, language: string): Promise<Piece[][]> {
  const reader = readers()[language]
  if (!reader) throw new Error(`No reader for ${language}: say how it is read in site/landing/lib/code.ts`)
  if (!known.has(language)) known.set(language, Promise.resolve(reader()))
  return (await known.get(language)!)(text)
}
/** The same as HTML, a line each. */
export const linesOf = async (text: string, language = 'ts') => (await readCode(text, language)).map(inked)
export const block = async (text: string, language = 'ts') => (await linesOf(text, language)).join('\n')
