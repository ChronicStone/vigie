/** What stands in for PostgreSQL, Redis and a provider: enough of each for its real client. */
import { createServer as createHttp } from 'node:http'
import { type AddressInfo, createServer, type Server } from 'node:net'

const listening = (server: Server) => new Promise<number>((done) => server.unref().listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)))
const message = (type: string, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5)
  head.write(type, 0)
  head.writeInt32BE(body.length + 4, 1)
  return Buffer.concat([head, body])
}
const ready = message('Z', Buffer.from('I'))
export const postgres = () =>
  listening(
    createServer((socket) => {
      let isOpen = false
      socket.on('error', () => {})
      socket.on('data', () => {
        socket.write(isOpen ? Buffer.concat([message('1'), message('2'), message('n'), message('C', Buffer.from('SELECT 0\0')), ready]) : Buffer.concat([message('R', Buffer.alloc(4)), ready]))
        isOpen = true
      })
    }),
  )
export const redis = () =>
  listening(
    createServer((socket) => {
      socket.on('error', () => {})
      socket.on('data', (data) => {
        for (const _ of data.toString().matchAll(/^\*\d+\r$/gm)) socket.write('+OK\r\n')
      })
    }),
  )
/** `got`: what it was asked, and whether the trace of the shop came with it. */
export const provider = (got: { url?: string; isTraced: boolean }[]) =>
  listening(
    createHttp((request, response) => {
      got.push({ url: request.url, isTraced: Boolean(request.headers.traceparent) })
      response.writeHead(request.url?.startsWith('/labels') ? 503 : 200).end('{}')
    }),
  )
