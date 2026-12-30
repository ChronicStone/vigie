import { defineConfig } from '@vigiejs/adonis'

export default defineConfig({ url: process.env.VIGIE_URL, service: 'shop-api', environment: 'production', ignore: { paths: ['/health'] }, ...(process.env.NO_LINES ? { follow: { logs: false } } : {}) })
