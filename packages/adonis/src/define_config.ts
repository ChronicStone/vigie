export type VigieConfig = {
  /** Where Vigie runs. Telemetry goes to `<url>/otlp`. Leave it empty to turn Vigie off, as in tests. */
  url?: string
  /** The ingest key. A Vigie running on your machine accepts data without one. */
  key?: string
  /** How this app appears in Vigie, such as `shop-api`. */
  service: string
  /** `production`, `staging` or `development`. Vigie shows them as PRD, STG and DEV. */
  environment: string
  version?: string
  /** Paths whose next segment is a secret, such as `webhooks` for `/webhooks/:token`. Masked before anything leaves the app. */
  secretPaths?: string[]
  /** Names of a query whose value is a secret, such as `code` for `/callback?code=…`. `token`, `password`, `signature` and the like always are. */
  secretQuery?: string[]
  /** Requests to skip entirely, such as health checks. */
  ignorePaths?: string[]
  /**
   * What you define about this app: `() => import('#vigie')`. The values that it names in a job's payload, an address, a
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
    /** Turn the switches of adonis-outbox on and off. */
    switches?: boolean
    /** Queue a job of adonis-outbox again, cancel it, ignore its failure, or run it now. */
    jobs?: boolean
  }
  /** Also print each event in the terminal. Defaults to true outside production. Without a `url`, each one is printed as a line of JSON, so nothing is lost. */
  pretty?: boolean
}

export function defineConfig(config: VigieConfig): VigieConfig {
  return config
}
