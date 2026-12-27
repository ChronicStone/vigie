import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type VigieConfig = {
  /** Where Vigie runs. Telemetry goes to `<url>/otlp`. Empty turns Vigie off, as in tests. Defaults to `VIGIE_URL`. */
  url?: string
  /** The ingest key. A Vigie running on your machine accepts data without one. Defaults to `VIGIE_KEY`. */
  key?: string
  /** How this app appears in Vigie. Defaults to `OTEL_SERVICE_NAME`, then the `name` in package.json. */
  service: string
  /** `production`, `staging` or `development`. Defaults to `NODE_ENV`. Vigie shows them as PRD, STG and DEV. */
  environment: string
  /** Defaults to `APP_VERSION`, then the `version` in package.json. */
  version?: string
  /** Paths whose next segment is a secret, such as `webhooks` for `/webhooks/:token`. Masked before anything leaves the app. */
  secretPaths?: string[]
  /** Names of a query whose value is a secret, such as `code` for `/callback?code=…`. `token`, `password`, `signature` and the like always are. */
  secretQuery?: string[]
  /** Requests to skip entirely. Defaults to `/health`. */
  ignorePaths?: string[]
  /**
   * What you define about this app: `() => import('./vigie.js')`. The values that it names in a job's payload, an address, a
   * body or an error are sent, and your Vigie can call its `load` and its buttons.
   */
  definitions?: () => unknown
  /** The key that `vigie apply` prints. With it, this app answers your Vigie, and no other. Without it, never. Defaults to `VIGIE_ANSWERS`. */
  answers?: string
  /**
   * What people may do here from your Vigie, beside the buttons of your definitions. Nothing unless you say so, and it needs
   * `answers`. In Vigie it takes the right to act on jobs, and a reason that is kept.
   */
  allow?: {
    /** Queue a dead letter of @nestjs/outbox again, or delete it. */
    jobs?: boolean
  }
  /** Also print each event in the terminal. Defaults to true outside production. Without a `url`, each one is printed as a line of JSON, so nothing is lost. */
  pretty?: boolean
}

export type VigieOptions = Partial<VigieConfig>

/** Loads `.env` when nothing set VIGIE_URL yet, so the app needs no config module for Vigie. */
export function loadEnv() {
  if (process.env.VIGIE_URL !== undefined) return
  const file = join(process.cwd(), '.env')
  if (!existsSync(file)) return
  try {
    process.loadEnvFile(file)
  } catch {}
}

function packageJson(): { name?: string; version?: string } {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
  } catch {
    return {}
  }
}

/** Every option has a default from the environment or package.json, so `VigieModule.forRoot()` needs none. */
export function resolveConfig(options: VigieOptions = {}): VigieConfig {
  loadEnv()
  const pkg = packageJson()
  const env = process.env
  return {
    url: options.url ?? env.VIGIE_URL ?? '',
    key: options.key ?? env.VIGIE_KEY ?? '',
    service: options.service ?? env.OTEL_SERVICE_NAME ?? env.APP_NAME ?? pkg.name?.replace(/^@[^/]+\//, '') ?? 'app',
    environment: options.environment ?? env.APP_ENV ?? env.NODE_ENV ?? 'development',
    version: options.version ?? env.APP_VERSION ?? pkg.version,
    secretPaths: options.secretPaths ?? [],
    secretQuery: options.secretQuery ?? [],
    ignorePaths: options.ignorePaths ?? ['/health'],
    definitions: options.definitions,
    answers: options.answers ?? env.VIGIE_ANSWERS,
    allow: options.allow,
    pretty: options.pretty,
  }
}
