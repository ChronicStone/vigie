import { expect, test } from 'bun:test'
import { setEnv } from '@vigiejs/sdk/setup'
import { addModule, addRegister } from '../cli/init.ts'

const fresh = `import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
`

test('adds the module to an empty imports array, after the last import', () => {
  const out = addModule(fresh)
  expect(out).toMatch(/import \{ AppService \} from '\.\/app\.service';\nimport \{ VigieModule \} from '@vigiejs\/nestjs';\n/)
  expect(out).toMatch(/imports: \[VigieModule\.forRoot\(\)\]/)
})

test('prepends to existing imports and keeps them', () => {
  const out = addModule(fresh.replace('imports: []', 'imports: [ConfigModule.forRoot()]'))
  expect(out).toMatch(/imports: \[VigieModule\.forRoot\(\), ConfigModule\.forRoot\(\)\]/)
})

test('keeps one import per line', () => {
  const out = addModule(fresh.replace('imports: []', 'imports: [\n    ConfigModule.forRoot(),\n  ]'))
  expect(out).toContain('imports: [\n    VigieModule.forRoot(),\n    ConfigModule.forRoot(),\n  ]')
})

test('creates imports when the module has none, and runs once', () => {
  const out = addModule(fresh.replace('  imports: [],\n', ''))
  expect(out).toMatch(/@Module\(\{\n  imports: \[VigieModule\.forRoot\(\)\],/)
  expect(addModule(out)).toBe(out)
})

test('register goes first, once', () => {
  const out = addRegister("import { NestFactory } from '@nestjs/core';\n")
  expect(out).toStartWith("import '@vigiejs/nestjs/register';\n")
  expect(addRegister(out)).toBe(out)
})

test('an env line is replaced, and what it said stays above it as a comment', () => {
  const once = setEnv('PORT=3000', 'VIGIE_URL', 'http://a')
  expect(setEnv(once, 'VIGIE_URL', 'http://b')).toBe('PORT=3000\n# VIGIE_URL=http://a\nVIGIE_URL=http://b\n')
})

test('throws instead of guessing when imports is not an array', () => {
  expect(() => addModule(fresh.replace('imports: []', 'imports: sharedImports'))).toThrow(/not an array literal/)
})

test('a commented-out imports line is left alone', () => {
  const src = fresh.replace('  imports: [],\n', '  // imports: [OldModule],\n')
  const out = addModule(src)
  expect(out).toMatch(/\/\/ imports: \[OldModule\]/)
  expect(out).toMatch(/@Module\(\{\n  imports: \[VigieModule\.forRoot\(\)\],/)
})

test('an imports key outside @Module is not touched', () => {
  const src = fresh.replace('  imports: [],\n', '') + '\nexport const other = { imports: [] }\n'
  const out = addModule(src)
  expect(out).toMatch(/export const other = \{ imports: \[\] \}/)
  expect(out).toMatch(/@Module\(\{\n  imports: \[VigieModule\.forRoot\(\)\],/)
})

test('nested imports inside another module call are not the top-level one', () => {
  const src = fresh.replace('imports: []', 'imports: [TypeOrmModule.forRootAsync({ imports: [ConfigModule] })]')
  const out = addModule(src)
  expect(out).toMatch(/imports: \[VigieModule\.forRoot\(\), TypeOrmModule\.forRootAsync\(\{ imports: \[ConfigModule\] \}\)\]/)
})
