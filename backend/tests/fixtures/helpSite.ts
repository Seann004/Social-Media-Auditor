/**
 * A small fake help site for the fake social app, on its own port (so its own host, as a real help center is): a front page
 * linking a teen-accounts page, a reporting page, a careers page, many topic pages, and a page on another site. Fake text only.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const HELP_TEEN_TEXT = 'Every new account of a person under 18 is private from the start: only followers they approve can see their posts.'
export const HELP_REPORT_TEXT = 'To report a post, open its "…" menu and choose Report. Reports are anonymous.'
export const HELP_BLOCK_TEXT = 'When you block someone, they are not told that you blocked them, and they can no longer see your posts.'

export interface HelpSiteOptions {
  /** How many extra "teen privacy topic" pages the front page links (for the page limit). */
  topics?: number
  /** Paths robots.txt disallows. */
  disallow?: string[]
  /** Answer nothing: every request is dropped. */
  down?: boolean
  /**
   * Pages at numeric addresses, as large help centers have: the front page links a "Staying safe" topic page, which links the
   * page on blocking by its title only, next to unrelated pages; links carry tracking parameters.
   */
  numeric?: boolean
  /** The front page also links posts, as an app's start page does: long captions, words like "family" only in the address. */
  startPosts?: boolean
  /** An address on another site that the front page links as the company's "Transparency Center". */
  transparencyUrl?: string
  /**
   * The front page has a search box (a GET form to /search); /search lists two articles and a link to another site. /contact has
   * only a POST form, and /careers no form.
   */
  search?: boolean
  /** Another site's address: /support-form-away has a search box whose GET form submits to that site's /search. */
  awayFormSite?: string
  /** Another site's address: /search answers with a redirect to that site's /search. */
  searchRedirectSite?: string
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
      ${topics.map((path) => `<a href="${path}">${path}</a>`).join(' ')}
      ${opts.numeric ? '<a href="/topic/7731?helpref=hc_fnav">Staying safe</a> <a href="/topic/9001?helpref=hc_fnav">Business tools</a>' : ''}
      ${opts.transparencyUrl ? `<a href="${opts.transparencyUrl}">Transparency Center</a>` : ''}
      ${opts.search ? '<form action="/search" method="get" role="search"><input type="search" name="q" aria-label="Search help"><button>Search</button></form>' : ''}
      ${opts.startPosts ? '<a href="/post/@safefamily/1">Our trip to the beach this weekend with everyone, so much fun and sun</a> <a href="/post/@blockparty/2">x</a>' : ''}`,
    ),
    '/topic/7731': html(
      'Staying safe',
      `<h1>Staying safe</h1><a href="/answer/48213?helpref=topq">What happens when you block someone</a>
      <a href="/answer/48213?helpref=related">What happens when you block someone</a> <a href="/answer/55555?helpref=topq">Change your profile photo</a>`,
    ),
    '/topic/9001': html('Business tools', '<h1>Business tools</h1><a href="/answer/66666">Run an ad</a>'),
    '/answer/48213': html('Blocking people', `<h1>Blocking people</h1><p>${HELP_BLOCK_TEXT}</p>`),
    '/answer/55555': html('Profile photo', '<p>Tap your photo to change it.</p>'),
    '/answer/66666': html('Ads', '<p>Ads reach more people.</p>'),
    '/teen-accounts': html('Accounts for teens', `<h1>Accounts for teens</h1><p>${HELP_TEEN_TEXT}</p>`),
    '/reporting': html('Report a post', `<h1>Reporting</h1><p>${HELP_REPORT_TEXT}</p>`),
    '/search': html(
      'Search results',
      `<h1>Search results</h1><ul><li><a href="/teen-accounts">Private accounts for teens</a></li><li><a href="/private-account">Make your account private</a></li>
      <li><a href="http://elsewhere.invalid/private">Private settings elsewhere</a></li></ul>`,
    ),
    '/private-account': html('Make your account private', '<h1>Make your account private</h1><p>Open Settings, then Privacy, and turn on Private account.</p>'),
    // A search box with no form, as TikTok's help centre has: a script opens the results when Enter is pressed.
    '/support': html(
      'Support',
      `<h1>Support</h1><input type="text" placeholder="Search help articles" aria-label="Search help articles"
      onkeydown="if (event.key === 'Enter') location.href = '/search?q=' + encodeURIComponent(this.value)">`,
    ),
    // The same box, but its results are on another website.
    '/support-away': html(
      'Support',
      `<h1>Support</h1><input type="search" aria-label="Search" onkeydown="if (event.key === 'Enter') location.href = 'http://elsewhere.invalid/search?q=' + encodeURIComponent(this.value)">`,
    ),
    '/support-form-away': html(
      'Support',
      `<h1>Support</h1><form action="${opts.awayFormSite ?? 'http://elsewhere.invalid'}/search" method="get"><input type="search" name="q" aria-label="Search help"></form>`,
    ),
    '/contact': html('Contact', '<form action="/contact" method="post"><input type="search" name="q"><button>Send</button></form>'),
    '/careers': html('Careers', '<h1>Careers</h1><p>We are hiring engineers.</p>'),
    '/post/@safefamily/1': html('A post', '<p>Beach day.</p>'),
    '/post/@blockparty/2': html('A post', '<p>Party.</p>'),
    ...Object.fromEntries(topics.map((path) => [path, html('Topic', `<p>Teen privacy topic ${path}: accounts for teens are private.</p>`)])),
  }
  const robots = `User-agent: *\n${(opts.disallow ?? []).map((p) => `Disallow: ${p}`).join('\n')}\n`
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://help.invalid').pathname
    requests.push(path)
    if (opts.down) return void req.socket.destroy()
    if (path === '/robots.txt') return void res.writeHead(200, { 'content-type': 'text/plain' }).end(robots)
    if (path === '/search' && opts.searchRedirectSite) return void res.writeHead(302, { location: `${opts.searchRedirectSite}/search` }).end()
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
