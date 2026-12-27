#!/usr/bin/env node
/**
 * `npx @vigiejs/nestjs init`: everything a Nest app needs to send its telemetry to Vigie.
 * In CI: `npx @vigiejs/nestjs init --url=https://vigie.example.com --key=vk_…`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { askForKey, type Found, logsOf, nameEnv, replacedIn, sayHello, setEnv, vigieGiven, vigieHere, watcherIn } from '@vigiejs/sdk/setup'

const color = (code: number) => (text: string) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text)
const green = color(32)
const yellow = color(33)
const cyan = color(36)
const bold = color(1)
const ok = (text: string) => console.log(`${green('✓')} ${text}`)
const warn = (text: string) => console.log(`${yellow('!')} ${text}`)

const cwd = process.cwd()
const flags = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => {
      const [key, ...value] = arg.slice(2).split('=')
      return [key, value.length ? value.join('=') : 'true']
    }),
) as { url?: string; key?: string; 'no-install'?: string }

async function prompt(question: string, fallback = '') {
  if (!process.stdin.isTTY) return fallback
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(`${question}${fallback ? ` (${fallback})` : ''} `)
  rl.close()
  return answer.trim() || fallback
}

const allowThere = ({ code, url }: { code: string; url: string }) => console.log(`Allow it in Vigie. Code ${bold(code)}\n  ${cyan(url)}`)

function packageManager() {
  if (existsSync(join(cwd, 'pnpm-lock.yaml'))) return { name: 'pnpm', add: ['add'] }
  if (existsSync(join(cwd, 'yarn.lock'))) return { name: 'yarn', add: ['add'] }
  if (existsSync(join(cwd, 'bun.lock')) || existsSync(join(cwd, 'bun.lockb'))) return { name: 'bun', add: ['add'] }
  return { name: 'npm', add: ['install'] }
}

/** Puts `import '@vigiejs/nestjs/register'` first in main.ts, so tracing starts before Nest loads. */
export function addRegister(source: string) {
  if (source.includes('@vigiejs/nestjs/register')) return source
  const semi = /from ['"][^'"]+['"];/.test(source) ? ';' : ''
  return `import '@vigiejs/nestjs/register'${semi}\n${source}`
}

/** The text range of the object passed to `@Module(…)`, braces included, skipping strings and comments. */
function moduleObject(source: string): { open: number; close: number } | null {
  const at = /@Module\(\s*\{/.exec(source)
  if (!at) return null
  const open = at.index + at[0].length - 1
  let depth = 0
  for (let i = open; i < source.length; i++) {
    const c = source[i]
    if (c === '/' && source[i + 1] === '/') i = source.indexOf('\n', i) === -1 ? source.length : source.indexOf('\n', i)
    else if (c === '/' && source[i + 1] === '*') i = source.indexOf('*/', i + 2) + 1
    else if (c === "'" || c === '"' || c === '`') {
      for (i++; i < source.length && source[i] !== c; i++) if (source[i] === '\\') i++
    } else if (c === '{' || c === '[' || c === '(') depth++
    else if (c === '}' || c === ']' || c === ')') {
      depth--
      if (depth === 0) return { open, close: i }
    }
  }
  return null
}

/** Where `imports:` sits at the top level of the module object, ignoring comments and nested objects. */
function topLevelImports(source: string, range: { open: number; close: number }) {
  let depth = 0
  for (let i = range.open; i < range.close; i++) {
    const c = source[i]
    if (c === '/' && source[i + 1] === '/') i = source.indexOf('\n', i)
    else if (c === '/' && source[i + 1] === '*') i = source.indexOf('*/', i + 2) + 1
    else if (c === "'" || c === '"' || c === '`') {
      for (i++; i < range.close && source[i] !== c; i++) if (source[i] === '\\') i++
    } else if (c === '{' || c === '[' || c === '(') depth++
    else if (c === '}' || c === ']' || c === ')') depth--
    else if (depth === 1 && /\bimports\s*:/y.test(source.slice(i, i + 40)) && !/[\w$]/.test(source[i - 1] ?? '')) {
      const colon = source.indexOf(':', i)
      let value = colon + 1
      while (/\s/.test(source[value] ?? '')) value++
      return { value }
    }
  }
  return null
}

/** Adds `VigieModule.forRoot()` to the root module's imports, creating the array when there is none. Throws rather than guess. */
export function addModule(source: string) {
  if (/\bVigieModule\b/.test(source)) return source
  const range = moduleObject(source)
  if (!range) throw new Error('No @Module({ … }) found in the root module.')
  const found = topLevelImports(source, range)
  if (found && source[found.value] !== '[') throw new Error('Its imports is not an array literal.')

  const quote = /from "/.test(source) ? '"' : "'"
  const semi = /from ['"][^'"]+['"];/.test(source) ? ';' : ''
  const importLine = `import { VigieModule } from ${quote}@vigiejs/nestjs${quote}${semi}\n`
  let next: string
  if (found) {
    const at = found.value + 1
    const empty = /^\s*\]/.test(source.slice(at))
    // One import per line stays one import per line.
    const line = /^[ \t]*\r?\n([ \t]*)/.exec(source.slice(at))
    const before = empty ? '' : line ? `\n${line[1]}` : ''
    next = `${source.slice(0, at)}${before}VigieModule.forRoot()${empty ? '' : line ? ',' : ', '}${source.slice(at)}`
  } else {
    next = `${source.slice(0, range.open + 1)}\n  imports: [VigieModule.forRoot()],${source.slice(range.open + 1)}`
  }
  const lastImport = [...next.matchAll(/^import[^;]*?from\s+['"][^'"]+['"];?[ \t]*$/gm)].at(-1)
  const at = lastImport ? lastImport.index! + lastImport[0].length + 1 : 0
  return next.slice(0, at) + importLine + next.slice(at)
}

function edit(path: string, change: (source: string) => string) {
  const before = readFileSync(path, 'utf8')
  const after = change(before)
  if (after !== before) writeFileSync(path, after)
  return after !== before
}

async function main() {
  const pkgPath = join(cwd, 'package.json')
  if (!existsSync(pkgPath)) throw new Error('Run this in your Nest app, next to its package.json.')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string; dependencies?: Record<string, string> }
  if (!pkg.dependencies?.['@nestjs/core']) throw new Error('This is not a Nest app: @nestjs/core is not in its dependencies.')
  const service = process.env.OTEL_SERVICE_NAME ?? pkg.name?.replace(/^@[^/]+\//, '') ?? 'app'

  if (!pkg.dependencies['@vigiejs/nestjs'] && flags['no-install'] !== 'true') {
    const pm = packageManager()
    const spec = process.env.VIGIE_NESTJS_SPEC ?? '@vigiejs/nestjs'
    console.log(`Installing @vigiejs/nestjs with ${pm.name}…`)
    const result = spawnSync(pm.name, [...pm.add, spec], { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
    if (result.status !== 0) throw new Error(`${pm.name} could not install @vigiejs/nestjs.`)
  }

  let vigie: Found | null = null
  if (flags.url) vigie = await vigieGiven(flags.url)
  else {
    vigie = await vigieHere()
    if (vigie) ok(`Found Vigie at ${vigie.url}`)
  }
  if (!vigie) {
    vigie = await vigieGiven(await prompt('Where does Vigie run?', 'http://localhost:5310'))
  }

  let key = flags.key ?? ''
  let environment: string | undefined
  if (!key && vigie.mode === 'server') {
    const allowed = await askForKey(vigie, service, allowThere)
    key = allowed?.key ?? (await prompt('Paste an ingest key from Vigie, Settings, Keys:'))
    environment = allowed?.environment
  }

  const main = ['src/main.ts', 'src/main.js'].map((file) => join(cwd, file)).find(existsSync)
  const root = ['src/app.module.ts', 'src/app.module.js'].map((file) => join(cwd, file)).find(existsSync)
  // Another tool that watches the app stays the one that starts it.
  const watcher = main && readFileSync(main, 'utf8').includes('@vigiejs/nestjs/register') ? undefined : watcherIn(pkg.dependencies)
  if (watcher) {
    if (!process.env.VIGIE_INIT) warn(`${watcher} watches this app already, so src/main.ts stays as it is. To have the requests in both: https://vigie.chronicstone.dev/docs/install/beside`)
  } else if (main && edit(main, addRegister)) ok('Traces start first in src/main.ts')
  else if (!main) warn("No src/main.ts: add import '@vigiejs/nestjs/register' at the top of your entry file.")
  if (!root) warn('No src/app.module.ts: add VigieModule.forRoot() to your root module imports.')
  else {
    try {
      if (edit(root, addModule)) ok('VigieModule.forRoot() added to src/app.module.ts')
    } catch (error) {
      warn(`src/app.module.ts was left as it is. ${(error as Error).message} Add VigieModule.forRoot() to its imports by hand.`)
    }
  }

  const envPath = join(cwd, '.env')
  const env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
  const replaced = replacedIn(env, { VIGIE_URL: vigie.url, VIGIE_KEY: key })
  writeFileSync(envPath, setEnv(setEnv(env, 'VIGIE_URL', vigie.url), 'VIGIE_KEY', key))
  ok('VIGIE_URL and VIGIE_KEY written to .env')
  if (replaced.length) warn(`${replaced.join(' and ')} said something else there. What it was is kept above, as a comment.`)
  const example = join(cwd, '.env.example')
  if (existsSync(example)) edit(example, (source) => nameEnv(source, 'VIGIE_URL', 'VIGIE_KEY'))

  const wrong = await sayHello(vigie, key, service)
  if (!wrong) {
    ok(`Vigie received a test event from ${service}`)
    // `vigie init` says it once, for all the apps it connects.
    if (!process.env.VIGIE_INIT) console.log(`  Start the app: each request now shows up at ${logsOf(vigie, environment)}`)
  } else {
    warn(`${wrong} The app is set up; fix VIGIE_URL or VIGIE_KEY in .env, then run this again.`)
    process.exitCode = 1
  }
}

const invoked = process.argv[1] && /init\.(js|ts)$|vigie-nestjs$/.test(process.argv[1])
if (invoked) {
  if (process.argv[2] && process.argv[2] !== 'init' && !process.argv[2].startsWith('--')) {
    console.log('Usage: npx @vigiejs/nestjs init [--url=https://vigie.example.com] [--key=vk_…] [--no-install]')
    process.exit(1)
  }
  main().catch((error: Error) => {
    console.error(`${yellow('✗')} ${error.message}`)
    process.exit(1)
  })
}
