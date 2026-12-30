import { defineConfig } from '@vigiejs/adonis'

export default defineConfig({ url: process.env.VIGIE_URL, service: 'shop-api', environment: process.env.VIGIE_ENVIRONMENT ?? 'production' })
