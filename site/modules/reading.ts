/** Every block of code in the docs is read by the app's own reading, in its inks: web/src/kit/reading.module.css. */
import { addTemplate, defineNuxtModule } from '@nuxt/kit'
import { type Piece, written } from '../../web/src/kit/reading'
import { imported, inks } from '../kit'

type Node = string | [tag: string, props: Record<string, unknown>, ...inside: Node[]]
type Block = { code: string; language?: string; highlights?: number[] }

const textOf = (node: Node): string => (typeof node === 'string' ? node : node.slice(2).map((each) => textOf(each as Node)).join(''))
const childrenOf = (node: Node, tag: string) => (typeof node === 'string' ? [] : (node.slice(2) as Node[]).filter((each): each is Exclude<Node, string> => typeof each !== 'string' && each[0] === tag))
/** On a phone each row is a small list, so a cell says which column it is from. A table of names with their default is drawn as fields: the default under the name, what it does beside them. */
function labelled(table: Exclude<Node, string>) {
  const [head] = childrenOf(table, 'thead'), [body] = childrenOf(table, 'tbody')
  if (!head || !body) return
  const names = childrenOf(childrenOf(head, 'tr')[0]!, 'th').map(textOf)
  if (names.length === 3 && names[1] === 'Default') table[1].class = 'fields'
  for (const row of childrenOf(body, 'tr')) for (const [i, cell] of childrenOf(row, 'td').entries()) if (i && names.length > 2) cell[1]['data-label'] = names[i]
}

export default defineNuxtModule({
  meta: { name: 'reading' },
  async setup(_, nuxt) {
    nuxt.options.css.push(addTemplate({ filename: 'inks.css', write: true, getContents: inks }).dst)
    const { readCode } = await imported<{ readCode: (text: string, language: string) => Promise<Piece[][]> }>('landing/lib/code.ts')
    const read = async (node: Node): Promise<void> => {
      if (typeof node === 'string') return
      const [tag, props, ...inside] = node
      if (tag === 'table') labelled(node)
      if (tag !== 'pre') return void (await Promise.all(inside.map(read)))
      const { code, language = 'text', highlights = [] } = props as Block
      const lines = await readCode(code.replace(/\n$/, ''), language)
      node.splice(2, Infinity, ['code', {}, ...lines.flatMap((pieces, i): Node[] => [['span', { class: highlights.includes(i + 1) ? 'line highlight' : 'line' }, ...pieces.filter(({ text }) => text).map((piece): Node => (piece.ink ? ['span', { 'data-ink': piece.ink }, written(piece)] : piece.text)), '\n']])])
    }
    nuxt.hook('content:file:afterParse' as never, (async ({ content }: { content: { body?: { value?: Node[] } } }) => {
      await Promise.all((content.body?.value ?? []).map(read))
    }) as never)
  },
})
