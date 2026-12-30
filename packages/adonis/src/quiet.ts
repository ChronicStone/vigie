/** What a browser, a host or a monitor asks of an app all day, and nobody wants to read: files, health checks, and the question that comes before a call from another site. */
const PATHS = ['/health', '/healthz', '/internal/healthz', '/ready', '/readiness', '/metrics', '/internal/metrics', '/favicon.ico', '/robots.txt', '/sitemap.xml', '/manifest.json', '/site.webmanifest', '/browserconfig.xml', '/ads.txt']
const FILE = /\.(?:css|[mc]?js|tsx?|jsx|map|woff2?|ttf|eot|otf|svg|png|jpe?g|gif|webp|ico|avif|mp[34]|webm|ogg|wav|pdf|vue|svelte|webmanifest|txt|xml)$/i
const OF_VITE = /^\/(?:@vite\/|@id\/|@fs\/|__vite|@react-refresh)/

export const isQuiet = (path: string, method?: string) => method === 'OPTIONS' || FILE.test(path) || OF_VITE.test(path) || PATHS.some((one) => path === one || path.startsWith(`${one}/`))
