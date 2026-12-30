import { defineConfig, destinations } from '@adonisjs/otel'
import { followQueries } from '@vigiejs/adonis'

export default defineConfig({
  serviceName: 'shop-api',
  environment: 'production',
  enabled: true,
  instrumentations: {},
  spanProcessors: [followQueries()],
  destinations: { vigie: destinations.otlp({ endpoint: `${process.env.VIGIE_URL}/otlp` }) },
})
