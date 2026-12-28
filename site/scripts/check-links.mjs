/** Every link between pages leads to a page, a heading or a file that exists, and so does every link to this site in the rest of the repository. Run it on the generated site: `node scripts/check-links.mjs`. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const out = '.output/public'
const { redirects } = JSON.parse(readFileSync('vercel.json', 'utf8'))
const old = redirects.map(({ source, destination }) => ({ from: new RegExp(`^${source.replace(/:\w+\*?/g, '.+')}$`), destination }))

const filesIn = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? filesIn(join(dir, name)) : [join(dir, name)]))
const pages = new Map(filesIn(out).filter((file) => file.endsWith('.html')).map((file) => [`/${relative(out, file)}`.replace(/(\/index)?\.html$/, '') || '/', readFileSync(file, 'utf8')]))
const idsOf = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id))
const ids = new Map([...pages].map(([path, html]) => [path, idsOf(html)]))

const broken = []
const look = (page, href) => {
  if (!href.startsWith('/') && !href.startsWith('#')) return
  const [address, anchor] = href.replaceAll('&amp;', '&').split('#')
  const path = decodeURI(address.split('?')[0]).replace(/\/$/, '') || (address ? '/' : page)
  if (!pages.has(path)) {
    if (!existsSync(join(out, path)) && !old.some(({ from }) => from.test(path))) broken.push(`${page}  ${href}`)
  } else if (anchor && !ids.get(path).has(decodeURIComponent(anchor))) broken.push(`${page}  ${href}  (no such heading)`)
}
for (const [page, html] of pages) {
  if (page === '/200' || page === '/404') continue
  for (const [, name] of html.matchAll(/<([A-Z][A-Za-z]+)[\s>]/g)) broken.push(`${page}  <${name}> was not drawn: the component is not found`)
  for (const [, href] of html.matchAll(/<a\s[^>]*?href="([^"]+)"/g)) look(page, href)
  for (const [, src] of html.matchAll(/<(?:img|source|script|link)\s[^>]*?(?:src|href)="(\/[^"]+)"/g)) if (!existsSync(join(out, decodeURI(src.split('?')[0]))) && !pages.has(src.replace(/\/$/, '') || '/')) broken.push(`${page}  ${src}  (no such file)`)
}
for (const { source, destination } of redirects) {
  const [path, anchor] = destination.split('#')
  if (!pages.has(path)) broken.push(`vercel.json  ${source} leads to ${destination}`)
  else if (anchor && !ids.get(path).has(anchor)) broken.push(`vercel.json  ${source} leads to ${destination}  (no such heading)`)
}

// What people read on GitHub, on npm and in Vigie itself. Not there when only this folder is built.
const SITE = /(?:https:\/\/vigie\.chronicstone\.dev|\$\{homepage\})(\/[\w/.#-]*[\w/])/g
const given = ['README.md', 'CHANGELOG.md', 'packages', 'cli', 'server', 'sdk', 'web/src'].map((name) => join('..', name)).filter((path) => existsSync(path))
const textsIn = (path) => (/node_modules|\/(build|dist)$/.test(path) ? [] : statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => textsIn(join(path, name))) : /\.(md|tsx?|json)$/.test(path) ? [path] : [])
let outside = 0
for (const file of given.flatMap(textsIn)) for (const [, href] of readFileSync(file, 'utf8').matchAll(SITE)) { outside++; look(relative('..', file), href) }

const all = [...new Set(broken)]
if (all.length) {
  console.error(`${all.join('\n')}\n\n${all.length} broken`)
  process.exit(1)
}
console.log(`${pages.size} pages, no broken link, nor in the ${outside} that lead here from the repository`)
