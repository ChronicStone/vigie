/**
 * The landing at "/" is a page of its own: plain HTML and one small script, without Vue or the docs' styles.
 * It is made from site/landing at build time, and again on each reload in dev.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { addDevServerHandler, defineNuxtModule } from '@nuxt/kit'
import { build } from 'esbuild'
import { eventHandler, setHeader } from 'h3'
import { bundle, imported, inks } from '../kit'

const TITLE = 'Vigie: what happened after the request?'
const TEXT = 'Self-hosted observability, on OpenTelemetry and ClickHouse. Follow an order across services, workers and retries.'

async function landing(root: string, site: string) {
  const [script, { page }] = await Promise.all([bundle('landing/main.ts', 'browser'), imported<{ page: () => Promise<string> }>('landing/page.ts')])
  const styles = (await Promise.all([join(root, 'app/assets/css/tokens.css'), join(root, 'landing/style.css')].map((file) => readFile(file, 'utf8')))).concat(inks()).join('\n')
  const css = (await build({ stdin: { contents: styles, loader: 'css' }, write: false, minify: true, bundle: false })).outputFiles[0]!.text
  const name = `landing/${createHash('sha256').update(script).digest('hex').slice(0, 10)}.js`
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${TITLE}</title><meta name="description" content="${TEXT}">
<link rel="canonical" href="${site}/"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><meta property="og:type" content="website"><meta property="og:url" content="${site}/"><meta property="og:title" content="${TITLE}"><meta property="og:description" content="${TEXT}"><meta property="og:image" content="${site}/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="preload" href="/fonts/host-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<script>try{var m=localStorage.getItem("nuxt-color-mode");if(m=="light"||m=="system"&&matchMedia("(prefers-color-scheme:light)").matches)document.documentElement.className="light"}catch{}</script>
<style>${css}</style>`
  return { name, script, html: `<!doctype html><html lang="en" class="dark"><head>${head}</head><body>${await page()}<script type="module" src="/${name}"></script></body></html>` }
}

export default defineNuxtModule({
  meta: { name: 'landing' },
  setup(_, nuxt) {
    const root = nuxt.options.rootDir, site = (nuxt.options as unknown as { site: { url: string } }).site.url
    addDevServerHandler({
      route: '',
      handler: eventHandler(async (event) => {
        const path = event.path.split('?')[0]!
        if (path !== '/' && !path.startsWith('/landing/')) return
        const made = await landing(root, site)
        setHeader(event, 'content-type', path === '/' ? 'text/html; charset=utf-8' : 'text/javascript')
        return path === '/' ? made.html : made.script
      }),
    })
    nuxt.hook('nitro:build:public-assets', async (nitro) => {
      const made = await landing(root, site), out = nitro.options.output.publicDir
      await mkdir(join(out, 'landing'), { recursive: true })
      await Promise.all([writeFile(join(out, 'index.html'), made.html), writeFile(join(out, made.name), made.script)])
    })
  },
})
