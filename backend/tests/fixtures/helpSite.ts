/**
 * A small fake help site for the fake social app, on its own port (so its own host, as a real help center is): a front page
 * linking a teen-accounts page, a reporting page, a careers page, many topic pages, and a page on another site. Fake text only.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const HELP_TEEN_TEXT = 'Every new account of a person under 18 is private from the start: only followers they approve can see their posts.'
export const HELP_REPORT_TEXT = 'To report a post, open its "…" menu and choose Report. Reports are anonymous.'

export interface HelpSiteOptions {
  /** How many extra "teen privacy topic" pages the front page links (for the page limit). */
  topics?: number
  /** Paths robots.txt disallows. */
  disallow?: string[]
  /** Answer nothing: every request is dropped. */
  down?: boolean
}

export interface HelpSite {
  url: string
  host: string
  requests: () => string[]
  close: () => Promise<void>
}

const html = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`

export async function startHelpSite(opts: HelpSiteOptions = {}): Promise<HelpSite> {
  const requests: string[] = []
  const topics = Array.from({ length: opts.topics ?? 0 }, (_, i) => `/teen-privacy-topic-${i}`)
  const pages: Record<string, string> = {
    '/': html(
      'Help Center',
      `<h1>Help Center</h1>
      <a href="/teen-accounts">Accounts for teens</a> <a href="/reporting">Report a post</a> <a href="/careers">Careers</a>
      <a href="http://elsewhere.invalid/teen-accounts">Teen accounts elsewhere</a>
      ${topics.map((path) => `<a href="${path}">${path}</a>`).join(' ')}`,
    ),
    '/teen-accounts': html('Accounts for teens', `<h1>Accounts for teens</h1><p>${HELP_TEEN_TEXT}</p>`),
    '/reporting': html('Report a post', `<h1>Reporting</h1><p>${HELP_REPORT_TEXT}</p>`),
    '/careers': html('Careers', '<h1>Careers</h1><p>We are hiring engineers.</p>'),
    ...Object.fromEntries(topics.map((path) => [path, html('Topic', `<p>Teen privacy topic ${path}: accounts for teens are private.</p>`)])),
  }
  const robots = `User-agent: *\n${(opts.disallow ?? []).map((p) => `Disallow: ${p}`).join('\n')}\n`
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://help.invalid').pathname
    requests.push(path)
    if (opts.down) return void req.socket.destroy()
    if (path === '/robots.txt') return void res.writeHead(200, { 'content-type': 'text/plain' }).end(robots)
    const page = pages[path]
    if (page === undefined) return void res.writeHead(404, { 'content-type': 'text/html' }).end(html('Not found', '<p>Not found.</p>'))
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    requests: () => [...requests],
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}
