import http from 'node:http'
import { defineConfig } from '@vigiejs/adonis'

/** Bun tells nobody what an app loads, so the app gives it. */
export default defineConfig({ service: 'shop-api', environment: 'production', pretty: false, ...(process.env.GIVES && { follow: { http } }) })
