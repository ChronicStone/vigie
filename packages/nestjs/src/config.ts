import { aboutPackage, type Before, fromEnv, readEnv, settle, type Settled, type VigieOptions as Common } from '@vigiejs/sdk/app'

/** The options of every app that Vigie follows, and what only a Nest app has. Each has a default from the environment or package.json. */
export type VigieOptions = Partial<Common> &
  Before & {
    /** The same as `release`. */
    version?: string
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
/** With what was left out. */
export type VigieConfig = Omit<VigieOptions, keyof Before> & { service: string; environment: string; version?: string; settled: Settled }

/** Every option has a default from the environment or package.json, so `VigieModule.forRoot()` needs none. */
export function resolveConfig(options: VigieOptions = {}): VigieConfig {
  readEnv()
  const [said, about] = [fromEnv(), aboutPackage()]
  const { secretPaths: _, secretQuery: __, ignorePaths: ___, ...rest } = options
  const settled = settle(options)
  return {
    ...rest,
    url: options.url ?? said.url ?? '',
    key: options.key ?? said.key ?? '',
    service: options.service ?? said.service ?? about.name ?? 'app',
    environment: options.environment ?? said.environment ?? 'development',
    version: options.release ?? options.version ?? said.release ?? about.version,
    answers: options.answers ?? said.answers,
    settled: { ...settled, ignore: { ...settled.ignore, paths: options.ignorePaths || options.ignore?.paths ? settled.ignore.paths : ['/health'] } },
  }
}
