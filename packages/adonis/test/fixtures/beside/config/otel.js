import { defineConfig, destinations } from '@adonisjs/otel'
import { followQueries } from '@vigiejs/adonis'

const to = (url) => destinations.otlp({ endpoint: `${url}/otlp` })
export default defineConfig({
  serviceName: 'shop-api',
  environment: 'production',
  enabled: true,
  spanProcessors: [followQueries()],
  destinations: { tracely: to(process.env.OTHER_URL), ...(process.env.IS_BOTH ? { vigie: to(process.env.VIGIE_URL) } : {}) },
})
