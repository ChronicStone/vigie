import http from 'node:http'
import https from 'node:https'
import { defineConfig } from '@vigiejs/adonis'
import { Redis } from 'ioredis'
import * as pg from 'pg'

export default defineConfig({
  url: process.env.VIGIE_URL,
  key: process.env.VIGIE_KEY,
  service: 'shop-api',
  environment: 'production',
  release: '7f3a1c9',
  follow: { redis: Redis, pg, http, https },
  providers: { 'api.parcelo.example': { name: 'parcelo', operations: { 'POST /labels/:id': 'labels.create' } }, '127.0.0.1': { name: 'pay-nest', operations: { 'GET /charges/:id': 'charges.read' } } },
  secrets: { paths: ['reset'], query: ['code'] },
  ignore: { paths: ['/health'], commands: ['quiet'] },
  relay: { path: '/vigie', key: process.env.PAGE_KEY ?? 'vb_shop', origins: ['https://shop.example'], services: ['shop-web'], releases: '/vigie-releases' },
})
