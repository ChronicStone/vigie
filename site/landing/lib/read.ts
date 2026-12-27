/** A name of code in its inks, as the app's own <Read> writes it: web/src/kit/ident.tsx. Used at build time and in the browser. */
import { readLog } from '../../../web/src/kit/log.ts'
import { isSentence, levelInk, methodInk, type NameOf, readName, said, statusInk } from '../../../web/src/kit/names.ts'
import { type Piece, written } from '../../../web/src/kit/reading.ts'

export const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
export const inked = (pieces: readonly Piece[]) => pieces.map((piece) => (piece.ink ? `<span data-ink="${piece.ink}">${escape(written(piece))}</span>` : escape(piece.text))).join('')

const AMOUNT = /^([<>~]?\d[\d.,]*)([ \u00a0]\p{L}+)$/u, LASTS = /^[<>~]?\d[\d.,]*[ \u00a0](?:ms|s|min|h|d)$/
/** Of 14 ms and 41 min the number is read, and its unit steps back. */
export const amount = (text: string) => escape(text).replace(AMOUNT, '$1<span class="unit">$2</span>')
/** A route, a job, a statement, an address, or words with one of them inside. Any other word stays as it is. */
export function read(text: string, of?: NameOf) {
  const name = said(text, of), pieces = readName(name, of)
  if (pieces) return `<span ${isSentence(pieces, of) ? 'data-says' : 'data-name'}>${inked(pieces)}</span>`
  return LASTS.test(text) ? amount(text) : escape(text)
}
export const level = (text: string) => `<code><span data-ink="${levelInk(text)}">${text}</span></code>`
export const log = (text: string) => `<code>${inked(readLog(text))}</code>`

const HEADER = /^([A-Za-z][A-Za-z-]*)(: )(.+)$/, STATUS = /^([1-5]\d\d)( .+)$/
/** A request and what was answered, one line each: the call, its status, its headers, its payload. */
export function readHttp(line: string): Piece[] {
  if (methodInk(line.split(' ')[0]!)) return readName(line) ?? readLog(line)
  const [, status, says = ''] = STATUS.exec(line) ?? [], [, header, colon = '', value = ''] = HEADER.exec(line) ?? []
  if (status) return [{ text: status, ink: statusInk(status) }, { text: says }]
  if (header) return [{ text: header, ink: 'log-field' }, { text: colon, ink: 'log-quiet' }, { text: value, ink: /^\d+$/.test(value) ? 'log-number' : 'log-string' }]
  return readLog(line)
}
