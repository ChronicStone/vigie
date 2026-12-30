import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

// Adonis turns a stub into code between backticks. A backtick inside one stops `node ace add @vigiejs/adonis`.
const adonis = createRequire(createRequire(import.meta.url).resolve('@adonisjs/core'))
const { compile } = (await import(createRequire(adonis.resolve('@adonisjs/application')).resolve('tempura'))) as { compile: (text: string, options: { props: string[] }) => (data: object) => string }
const folder = join(import.meta.dir, '../stubs')
const says: Record<string, string> = { 'config/vigie.stub': 'export default defineConfig(', 'otel.stub': "await start(() => import('#config/vigie'))" }

test('no stub is forgotten here', () => expect(readdirSync(folder, { recursive: true }).filter((file) => String(file).endsWith('.stub')).toSorted()).toEqual(Object.keys(says).toSorted()))
test.each(Object.entries(says))('%s renders', (file, holds) => {
  const given = { app: { configPath: (name: string) => name, makePath: (name: string) => name }, exports: ({ to }: { to: string }) => to }
  const text = compile(readFileSync(join(folder, file), 'utf8'), { props: Object.keys(given) })(given)
  expect(text).toContain(holds)
})
