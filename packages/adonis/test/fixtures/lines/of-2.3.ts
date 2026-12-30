/** The same app, started as 2.3 wrote it: OpenTelemetry has a config of its own, `config/otel.js`. */
import { init } from '@adonisjs/otel/init'

await init(import.meta.dirname)
await import('./app.ts')
