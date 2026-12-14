// A practice regulator website: a page that lists documents, the documents, and the ways a site can refuse.
import http from 'node:http'
import type { AddressInfo } from 'node:net'

export interface Reply {
  status?: number
  type?: string
  headers?: Record<string, string>
  body?: string | Buffer
  /** How many visits are cut off without an answer before this one is given. */
  drops?: number
  /** Sends the body in ten parts with this many milliseconds between them. */
  slowly?: number
  /** Sends the start of the body and then nothing more. */
  stalls?: boolean
}

export interface RegulatorSite {
  origin: string
  /** `host:port`, for the URL guard's list of allowed private hosts. */
  host: string
  set(path: string, reply: Reply): void
  hits: string[]
  close(): Promise<void>
}

function sendSlowly(res: http.ServerResponse, body: Buffer, pause: number): void {
  const part = Math.ceil(body.length / 10)
  const send = (from: number): void => {
    res.write(body.subarray(from, from + part))
    if (from + part >= body.length) res.end()
    else setTimeout(() => send(from + part), pause)
  }
  send(0)
}

export async function startRegulatorSite(): Promise<RegulatorSite> {
  const replies = new Map<string, Reply>()
  const hits: string[] = []
  const dropped = new Map<string, number>()
  const server = http.createServer((req, res) => {
    const path = req.url ?? '/'
    hits.push(path)
    const reply = replies.get(path) ?? { status: 404, body: 'Not found' }
    const already = dropped.get(path) ?? 0
    if (already < (reply.drops ?? 0)) {
      dropped.set(path, already + 1)
      req.socket.destroy()
      return
    }
    res.writeHead(reply.status ?? 200, { 'content-type': reply.type ?? 'text/html; charset=utf-8', ...reply.headers })
    const body = Buffer.from(reply.body ?? '')
    if (reply.stalls) res.write(body.subarray(0, 10))
    else if (reply.slowly) sendSlowly(res, body, reply.slowly)
    else res.end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin: `http://${host}`,
    host,
    set: (path, reply) => void replies.set(path, reply),
    hits,
    close: () => new Promise((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}

export const pdfReply = (body: Buffer): Reply => ({ type: 'application/pdf', body })

export const pageReply = (title: string, main: string): Reply => ({
  body: `<!doctype html><html><head><title>${title}</title></head><body>
    <header><nav><a href="/">Home</a><a href="/news">News of today</a></nav></header>
    <main>${main}</main><footer>Copyright, all rights reserved</footer></body></html>`,
})
