// From a regulator's website to the notice, the email and the checklist updates, with the app's own parts throughout.
// Only the outside world is made up: a website, the Claude and Groq services, the mail service and the database, all on this machine.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { createFollowUp } from '../../../../src/features/guidelineTracking/followUp.js'
import { createNewsSearch } from '../../../../src/features/guidelineTracking/newsSearch.js'
import { createNewsWatch } from '../../../../src/features/guidelineTracking/newsWatch.js'
import { createReview, type Review } from '../../../../src/features/guidelineTracking/review.js'
import type { AskAi } from '../../../../src/features/guidelineTracking/ruleAi.js'
import { createTracker, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { createWebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import type { Email } from '../../../../src/features/notifications/email.js'
import { createNotifier } from '../../../../src/features/notifications/notifier.js'
import { createMemoryNotifications, type MemoryNotifications } from '../../../helpers/memoryNotifications.js'
import { createMemoryReview, type MemoryReview } from '../../../helpers/memoryReview.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'
import { pageReply, pdfReply, startRegulatorSite, type RegulatorSite } from '../../../fixtures/regulatorSite.js'

const G = 'g-1'
const DAY_MS = 24 * 60 * 60 * 1000
const pdf = (...lines: string[]) => buildPdf([textPage(lines.flatMap((l) => [l, '']))])
// A real new edition keeps most of the old wording: see sameDocument.ts.
const KEPT = ['1.2 Services must give children a simple way to report harm to the service.', '1.3 Services must explain their rules to children in plain and simple language.']
const OLD = pdf('1.1 Services should remove reported content within 48 hours.', ...KEPT)
const NEW = pdf('1.1 Services must remove reported content within 24 hours.', ...KEPT, '1.4 Services must publish a yearly report about safety.')

let site: RegulatorSite
let claude: Server
let claudeUrl: string
let claudeSays: unknown[]
let searches: number

let now: Date
let tracking: MemoryTracking
let notices: MemoryNotifications
let checklist: MemoryReview
let emails: Email[]
let tracker: Tracker
let review: Review
let followUps: Promise<void>[]
let runNews: () => Promise<void>

const ask: AskAi = async (_system, user) => {
  const asked = JSON.parse(user) as { n: number }[]
  return 'question' in asked[0]
    ? { items: asked.map(({ n }) => ({ n, question: `Is duty ${n} met by the service?` })) }
    : { changes: asked.map(({ n }) => ({ n, direction: 'same', reason: 'Only clearer.' })) }
}

beforeAll(async () => {
  site = await startRegulatorSite()
  claude = createServer((req, res) => {
    req.resume().on('end', () => {
      searches += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: claudeSays }))
    })
  })
  await new Promise<void>((resolve) => claude.listen(0, '127.0.0.1', resolve))
  claudeUrl = `http://127.0.0.1:${(claude.address() as AddressInfo).port}`
})
afterAll(async () => {
  await closeBrowser()
  await site.close()
  await new Promise<void>((resolve) => claude.close(() => resolve()))
})

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  now = new Date('2026-12-01T08:00:00Z')
  searches = 0
  emails = []
  followUps = []
  tracking = createMemoryTracking({ [G]: 'Child Protection Code' })
  notices = createMemoryNotifications([{ userId: 'admin', userName: 'Admin', userEmail: 'admin@company.com' }], [{ userId: 'head', userName: 'Head', userEmail: 'head@company.com' }])
  checklist = createMemoryReview([{
    itemId: 'i-1', itemDescription: 'Does the service remove reported content within 48 hours?', category: 'Reporting', severity: 'critical', reference: '1.1',
    itemName: null, helpText: null, answerOptions: null, verbatimClauseText: 'Services should remove reported content within 48 hours.',
  }])
  const clock = () => now
  const notifier = createNotifier({ repo: notices.repo, mailer: async (email) => void emails.push(email), appUrl: 'https://app.test', now: clock })
  tracker = createTracker({
    repo: tracking.repo, files: tracking.files, now: clock,
    web: createWebReader({ guard: () => createUrlGuard({ allowedPrivateHosts: [site.host] }) }),
    events: { newVersion: (version) => void followUps.push(followUp.newVersion(version)), trouble: (trouble) => void followUps.push(followUp.trouble(trouble)) },
  })
  review = createReview({ repo: checklist.repo, compare: tracker.compare, ask, now: clock })
  const followUp = createFollowUp({ repo: tracking.repo, review, people: notices.repo, notifier, now: clock })
  const search = createNewsSearch({ CLAUDE_API_KEY: 'sk-test' }, { baseURL: claudeUrl, maxRetries: 0 })
  runNews = () => createNewsWatch({ repo: tracking.repo, people: notices.repo, notifier, search, now: clock }).runDue()
})
afterEach(() => vi.restoreAllMocks())

const listing = (...links: [path: string, label: string][]) =>
  site.set('/codes', pageReply('Codes and guidelines', `<ul>${links.map(([path, label]) => `<li><a href="${path}">${label}</a></li>`).join('')}</ul>`))
const OTHER: [string, string] = ['/files/Risk-Mitigation-Code.pdf', 'Risk Mitigation Code']
const follow = (documentUrl: string | null) =>
  tracker.track(G, { url: `${site.origin}/codes`, mode: 'link', documentUrl, frequency: 'weekly' } as Parameters<Tracker['track']>[1], 'admin')
/** The scheduled check of the next week, with everything it sets off. */
async function nextWeek(): Promise<void> {
  now = new Date(now.getTime() + 8 * DAY_MS)
  expect(await tracker.runDue()).toBe(1)
  await Promise.all(followUps)
}
const versions = () => tracking.repo.listVersions(G)

describe('a new edition under a new file name', () => {
  beforeEach(async () => {
    site.set('/files/Child-Protection-Code-2025.pdf', pdfReply(OLD))
    site.set(OTHER[0], pdfReply(pdf('1.1 Services write a risk plan.')))
    listing(OTHER, ['/files/Child-Protection-Code-2025.pdf', 'Child Protection Code (PDF)'])
    expect(await follow(`${site.origin}/files/Child-Protection-Code-2025.pdf`)).toMatchObject({ status: 'first_version' })
  })

  it.each([
    ['in place of the old one', false, 'Child Protection Code (PDF)'],
    ['next to the old one', true, 'Child Protection Code 2026, second edition (PDF)'],
  ])('is found %s, compared, told and emailed, and leads to checklist updates', async (_where, isOldListed, label) => {
    site.set('/uploads/2026/CPC_Child_Protection_Code_v2_final.pdf', pdfReply(NEW))
    listing(...(isOldListed ? [['/files/Child-Protection-Code-2025.pdf', 'Child Protection Code (PDF)'] as [string, string]] : []), OTHER, ['/uploads/2026/CPC_Child_Protection_Code_v2_final.pdf', label])
    await nextWeek()
    const [v2, v1] = await versions()
    expect([v2.versionNo, v1.versionNo]).toEqual([2, 1])
    expect(tracking.documents.get(v2.storagePath)?.equals(NEW)).toBe(true)
    const result = await review.compare(G, v1.id, v2.id)
    expect(result.changes.map((c) => [c.type, c.meaning?.direction])).toEqual([['modified', 'stricter'], ['added', 'stricter']])
    expect([...notices.rows.values()].map((n) => [n.userId, n.title])).toEqual([['admin', 'New version of Child Protection Code'], ['head', 'New version of Child Protection Code']])
    expect(emails.map((e) => e.to.email)).toEqual(['admin@company.com', 'head@company.com'])
    expect(emails[0].html).toContain('2 checklist updates wait for your decision.')
    expect((await review.list(G)).map((s) => s.kind)).toEqual(['edit', 'add'])
  })

  it('is not mistaken for another document that is new on the page', async () => {
    site.set('/files/Online-Advertising-Rules.pdf', pdfReply(pdf('1.1 Adverts are labelled.')))
    listing(OTHER, ['/files/Child-Protection-Code-2025.pdf', 'Child Protection Code (PDF)'], ['/files/Online-Advertising-Rules.pdf', 'Online Advertising Rules'])
    await nextWeek()
    expect(await versions()).toHaveLength(1)
    expect(emails).toEqual([])
  })

  it('is followed on: the next check finds nothing new', async () => {
    site.set('/files/Child-Protection-Code-2026.pdf', pdfReply(NEW))
    listing(OTHER, ['/files/Child-Protection-Code-2026.pdf', 'Child Protection Code (PDF)'])
    await nextWeek()
    await nextWeek()
    expect(await versions()).toHaveLength(2)
    expect(emails).toHaveLength(2)
  })
})

describe('a page where the names say nothing', () => {
  it('takes the only PDF that is new when the old one is gone', async () => {
    site.set('/media/a81f.pdf', pdfReply(OLD))
    listing(['/media/a81f.pdf', 'Download PDF'])
    await follow(`${site.origin}/media/a81f.pdf`)
    site.set('/media/77c0.pdf', pdfReply(NEW))
    listing(['/media/77c0.pdf', 'Download PDF'])
    await nextWeek()
    expect(await versions()).toHaveLength(2)
  })

  it('does not guess between two new ones: the check fails, for a person to look', async () => {
    site.set('/media/a81f.pdf', pdfReply(OLD))
    listing(['/media/a81f.pdf', 'Download PDF'])
    await follow(`${site.origin}/media/a81f.pdf`)
    listing(['/media/77c0.pdf', 'Download PDF'], ['/media/9d21.pdf', 'Download PDF'])
    await nextWeek()
    expect(await versions()).toHaveLength(1)
    expect((await tracker.state(G)).checks[0]).toMatchObject({ status: 'failed', detail: expect.stringMatching(/no longer links/) })
  })
})

describe('a new edition that the website check cannot see', () => {
  const SOURCE = 'https://news.test/new-child-protection-code'
  const answer = (verdict: object) => [
    { type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'x' } },
    { type: 'web_search_tool_result', tool_use_id: 'srv_1', content: [{ type: 'web_search_result', url: SOURCE, title: 'News', encrypted_content: 'e', page_age: null }] },
    { type: 'text', text: JSON.stringify(verdict) },
  ]
  beforeEach(async () => {
    site.set('/files/Child-Protection-Code-2025.pdf', pdfReply(OLD))
    listing(['/files/Child-Protection-Code-2025.pdf', 'Child Protection Code (PDF)'])
    await follow(`${site.origin}/files/Child-Protection-Code-2025.pdf`)
  })

  it('is found by the weekly AI search, which tells and emails the admins once', async () => {
    now = new Date('2026-12-20T08:00:00Z')
    claudeSays = answer({ newEdition: true, edition: 'Second edition', publishedOn: '2026-12-15', sourceUrl: SOURCE, summary: 'The second edition takes effect in 2027.' })
    await runNews()
    expect(searches).toBe(1)
    expect(emails).toHaveLength(1)
    expect(emails[0]).toMatchObject({ to: { email: 'admin@company.com' }, subject: 'There may be a new edition of Child Protection Code' })
    for (const said of ['Second edition (2026-12-15)', SOURCE, 'please check it', 'also change the tracked address', '/versions?upload=1']) expect(emails[0].html).toContain(said)
    expect((await tracker.state(G)).checks[0].detail).toMatch(/^AI news search: there may be a new edition, Second edition/)
    now = new Date('2026-12-28T08:00:00Z')
    await runNews()
    expect(searches).toBe(2)
    expect(emails).toHaveLength(1)
  })

  it('stays quiet when the AI names a source that its search did not return', async () => {
    now = new Date('2026-12-20T08:00:00Z')
    claudeSays = answer({ newEdition: true, edition: 'Second edition', publishedOn: '2026-12-15', sourceUrl: 'https://made-up.test/', summary: 'It is out.' })
    await runNews()
    expect(searches).toBe(1)
    expect(emails).toEqual([])
  })
})
