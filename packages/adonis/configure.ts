import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type Configure from '@adonisjs/core/commands/configure'
import { askForKey, type Found, logsOf, nameEnv, replacedIn, sayHello, setEnv, vigieGiven, vigieHere } from '@vigiejs/sdk/setup'
import { stubsRoot } from './stubs/main.js'

/** Not the official package, which is set up here. */
const BRINGS_OTEL_ALREADY = /^@opentelemetry\/sdk-(?:node|trace-node|trace-base|trace)$/m
type Package = { name?: string; version?: string; dependencies?: Record<string, string> }
const packageOf = (command: Configure) => JSON.parse(readFileSync(command.app.makePath('package.json'), 'utf8')) as Package

/** What the app says about itself: in `.env` first, then in its package.json. */
function identity(command: Configure) {
  const { name = '', version = '' } = packageOf(command)
  return {
    APP_NAME: process.env.APP_NAME || name.replace(/^@[^/]+\//, '') || 'app',
    APP_VERSION: process.env.APP_VERSION || version || '0.0.0',
    APP_ENV: process.env.APP_ENV || 'development',
  }
}

/** @adonisjs/otel starts with bin/server.ts alone, and a worker is a command: without this its runs have no trace. */
async function traceWorkers(command: Configure) {
  const project = await (await command.createCodemods()).getTsMorphProject()
  const file = project?.getSourceFile(command.app.makePath('bin/console.ts'))
  if (!file || file.getText().includes('otel.js')) return
  file.insertStatements(0, [
    '/**',
    ' * Workers are traced like the server. Any other command starts without it.',
    ' */',
    "if (/^(outbox:run|queue:work)$/.test(process.argv[2] ?? '')) await import('../otel.js')",
    '',
  ])
  await file.save()
}

/**
 * `node ace add @vigiejs/adonis`, or `node ace configure @vigiejs/adonis --url=https://vigie.example.com --key=vk_…` in CI.
 */
export async function configure(command: Configure) {
  const flags = command.parsedFlags as { url?: string; key?: string }
  const installer = await command.createCodemods()
  const about = identity(command)
  // Adonis writes there too, over what was there.
  const example = command.app.makePath('.env.example')
  const inGit = existsSync(example) ? readFileSync(example, 'utf8') : undefined
  const service = about.APP_NAME

  /** Traces and metrics come from the official package. It is set up first, pointed at Vigie. */
  const hadOtel = existsSync(command.app.configPath('otel.ts'))
  // One that is there already, whatever it is called, stays the only one.
  const beside = Boolean(process.env.VIGIE_BESIDE) || BRINGS_OTEL_ALREADY.test(Object.keys(packageOf(command).dependencies ?? {}).join('\n'))
  if (!hadOtel && !beside) {
    const installed = '@adonisjs/otel' in (packageOf(command).dependencies ?? {}) || (await installer.installPackages([{ name: '@adonisjs/otel', isDevDependency: false }]))
    if (installed) {
      const { exitCode } = await command.kernel.exec('configure', ['@adonisjs/otel'])
      if (exitCode === 0) {
        // Replace the config it just wrote with one that sends to Vigie.
        const overwrite = await command.createCodemods()
        overwrite.overwriteExisting = true
        await overwrite.makeUsingStub(stubsRoot, 'config/otel.stub', {})
        // It also wrote these three in .env, over what the app had there.
        await overwrite.defineEnvVariables(about)
        await traceWorkers(command)
      }
      else command.logger.warning('Traces are not set up: @adonisjs/otel failed to configure. Events still go to Vigie.')
    }
  }

  let vigie: Found | null = null
  if (flags.url) vigie = await vigieGiven(flags.url)
  else vigie = await vigieHere()
  if (vigie && !flags.url) command.logger.success(`Found Vigie at ${vigie.url}`)
  if (!vigie) {
    vigie = await vigieGiven(await command.prompt.ask('Where does Vigie run?', { default: 'http://localhost:5310' }))
  }

  let key = flags.key ?? ''
  let environment: string | undefined
  const allowThere = ({ code, url }: { code: string; url: string }) => {
    command.logger.info(`Allow ${command.colors.cyan(service)} in Vigie. Code ${command.colors.bold(code)}`)
    command.logger.log(`  ${url}`)
  }
  if (!key && vigie.mode === 'server') {
    const allowed = await askForKey(vigie, service, allowThere)
    key = allowed?.key ?? (await command.prompt.secure('Paste an ingest key from Vigie, Settings, Keys'))
    environment = allowed?.environment
  }

  // Created only now: codemods read the files once, and the step above just changed them.
  const codemods = await command.createCodemods()
  await codemods.makeUsingStub(stubsRoot, 'config/vigie.stub', {})
  await codemods.updateRcFile((rc) => rc.addProvider('@vigiejs/adonis/vigie_provider'))
  // The server stack runs for every request, so a 404 is recorded too.
  await codemods.registerMiddleware('server', [{ path: '@vigiejs/adonis/vigie_middleware', position: 'after' }])
  const envPath = command.app.makePath('.env')
  const env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
  const values = { VIGIE_URL: vigie.url, VIGIE_KEY: key }
  const replaced = replacedIn(env, values)
  await codemods.defineEnvVariables(values, { omitFromExample: ['VIGIE_KEY'] })
  if (replaced.length) {
    // Adonis writes over what was there, and a key is shown once.
    writeFileSync(envPath, setEnv(setEnv(env, 'VIGIE_URL', vigie.url), 'VIGIE_KEY', key))
    command.logger.warning(`${replaced.join(' and ')} said something else in .env. What it was is kept there, as a comment.`)
  }
  await codemods.defineEnvValidations({
    leadingComment: 'Where this app sends its telemetry. Leave VIGIE_URL empty to send nothing, as in tests.',
    variables: {
      VIGIE_URL: "Env.schema.string.optional({ format: 'url', tld: false })",
      VIGIE_KEY: 'Env.schema.string.optional()',
      VIGIE_ANSWERS: 'Env.schema.string.optional()',
    },
  })

  if (beside && !hadOtel && !process.env.VIGIE_INIT) command.logger.info('OpenTelemetry follows this app already, and stays as it is. To have its requests in Vigie too: https://vigie.chronicstone.dev/docs/install/beside')
  if (hadOtel) {
    command.logger.info('config/otel.ts already existed, so it was left alone. To send traces to Vigie, add this destination:')
    command.logger.log("  destinations: { vigie: destinations.otlp({ endpoint: env.get('VIGIE_URL') + '/otlp', headers: { authorization: 'Bearer ' + env.get('VIGIE_KEY') } }) }")
  }

  if (inGit !== undefined) {
    const names = [...readFileSync(example, 'utf8').matchAll(/^([A-Z_][A-Z0-9_]*)=/gm)].map(([, name]) => name!)
    writeFileSync(example, nameEnv(inGit, ...names))
  }

  const wrong = await sayHello(vigie, key, service)
  if (!wrong) {
    command.logger.success(`Vigie received a test event from ${service}`)
    // `vigie init` says it once, for all the apps it connects.
    if (!process.env.VIGIE_INIT) command.logger.log(`  Start the app: each request now shows up at ${logsOf(vigie, environment)}`)
  } else command.logger.warning(`${wrong} The app is set up; fix VIGIE_URL or VIGIE_KEY in .env, then run node ace configure @vigiejs/adonis again.`)
}
