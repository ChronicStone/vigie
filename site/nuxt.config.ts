import { READING } from './kit'
import landing from './modules/landing'
import reading from './modules/reading'

const site = 'https://vigie.chronicstone.dev'

export default defineNuxtConfig({
  extends: ['docus'],
  modules: [landing, reading],
  css: ['~/assets/css/tokens.css', '~/assets/css/main.css'],
  devtools: { enabled: false },
  app: { head: { link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }] } },
  // The same key as the landing, so the choice of day or night follows from one to the other.
  colorMode: { preference: 'dark', fallback: 'dark', storageKey: 'nuxt-color-mode' },
  // Every picture is already the right size; an image service is not part of a static deploy.
  image: { provider: 'none' },
  // The two faces are files of this site, nothing is fetched from a font service.
  fonts: { providers: { google: false, bunny: false, fontshare: false, fontsource: false, googleicons: false, adobe: false } },
  ogImage: { enabled: false },
  site: { name: 'Vigie', url: site },
  // Code is read by modules/reading.ts. What changes that reading makes every page be read again.
  content: { build: { markdown: { highlight: false, ...{ reading: READING } } } },
  llms: {
    domain: site,
    title: 'Vigie',
    description: 'Self-hosted observability, on OpenTelemetry and ClickHouse: requests, jobs, database calls, providers and business processes.',
  },
  // Nuxt 4.4's payload cache rejects the key "/", which fails the prerender.
  experimental: { payloadExtraction: false },
  nitro: {
    preset: 'static',
    // "/" is the landing, written by modules/landing.ts.
    prerender: { routes: ['/docs/start/introduction'], ignore: [/^\/$/], crawlLinks: true, failOnError: true },
  },
  compatibilityDate: '2026-12-25',
})
