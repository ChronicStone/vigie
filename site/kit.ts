/** What the site takes from the app when it is built: its code, and the colours in which code is read. Nothing of it is copied by hand. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'

const site = dirname(fileURLToPath(import.meta.url))
const kit = (file: string) => readFileSync(join(site, '../web/src/kit', file), 'utf8')

/** The grammars of the app are asked for from its own files, and are installed here. */
const grammars: Plugin = {
  name: 'grammars',
  setup: (at) => at.onResolve({ filter: /^@shikijs\// }, ({ path, kind, pluginData }) => (pluginData === grammars ? null : at.resolve(path, { kind, resolveDir: site, pluginData: grammars }))),
}
export const bundle = async (entry: string, platform: 'browser' | 'node') => {
  const { outputFiles } = await build({ entryPoints: [join(site, entry)], bundle: true, write: false, plugins: [grammars], minify: platform === 'browser', format: 'esm', platform, target: platform === 'browser' ? 'es2022' : 'esnext' })
  return outputFiles[0]!.text
}
export const imported = async <T>(entry: string) => (await import(`data:text/javascript;base64,${Buffer.from(await bundle(entry, 'node')).toString('base64')}`)) as T

const COLOUR = /^ {2}--(k-bad-ink|k-text|k-lit|(?!k-)[a-z]+-[a-z]+): light-dark\(.*;$/gm
/** One colour for each kind of word, by day and by night, and the rules that give it. */
export function inks() {
  const colours = new Map<string, string>()
  for (const [line, name] of kit('tokens.css').matchAll(COLOUR)) if (!colours.has(name!)) colours.set(name!, line)
  return `:root {\n${[...colours.values()].join('\n')}\n}\n${(kit('reading.module.css').match(/^\[data-ink\]\[data-ink=.*$/gm) ?? []).join('\n')}\n`
}
/** Changes with the way the app reads: a page of the docs that was read before is read again. */
export const READING = createHash('sha256').update([...['highlighter.ts', 'reading.ts', 'names.ts', 'log.ts'].map(kit), readFileSync(join(site, 'landing/lib/code.ts'), 'utf8')].join()).digest('hex')
