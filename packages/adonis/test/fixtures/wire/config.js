import { defineConfig } from '@vigiejs/adonis'
import { defineEntity } from '@vigiejs/sdk'

export default defineConfig({ url: process.env.VIGIE_URL, service: 'shop-api', environment: process.env.NODE_ENV, release: '7f3a1c9', secrets: { paths: ['reset'] }, ignore: { paths: ['/health'] }, ...(process.env.NAMED && { definitions: () => defineEntity('order', { ids: ['route.params.id'] }) }) })
