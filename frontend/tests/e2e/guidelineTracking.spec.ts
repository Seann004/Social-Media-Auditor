import { expect, test, type Locator, type Page, type Route } from '@playwright/test'
import { buildPdf, textPage } from '../../../backend/tests/fixtures/simplePdf'
import { HEAD } from './stubApi'
import { ADMIN, GUIDELINE, installCoreStub, PASSWORD, seedCoreSession } from './coreStub'

// Browser checks for guideline tracking: the version history, and two real PDFs drawn side by side with their changes.
// The backend is stubbed. What it finds on a website, and how it compares, is tested in the backend.

const ID = GUIDELINE.guidelineId
const PAGE = { width: 595, height: 842 }
const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} sentence number ${i + 1} says the same in both editions.`)

// The changed line is the fourth on page 3 of the old edition, and on page 4 of the new one, which has a page added.
const LINE = 3
const oldPages = [filler(40, 'First'), filler(40, 'Second'), [...filler(LINE, 'Third'), 'Accounts of children must be reviewed.', ...filler(30, 'Last')], filler(40, 'End')]
const newPages = [filler(40, 'First'), ['A new page about location sharing.', ...filler(30, 'Extra')], filler(40, 'Second'), [...filler(LINE, 'Third'), 'Accounts of children must be private.', ...filler(30, 'Last')], filler(40, 'End')]
const pdf = (pages: string[][]) => buildPdf(pages.map((lines) => textPage(lines)))

/** The box of a whole printed line, as the backend reports it: pages from 1. */
const lineBox = (page: number, line: number) => ({ page, x: 72 / PAGE.width, y: (100 + line * 14 - 10) / PAGE.height, w: 190 / PAGE.width, h: 13 / PAGE.height, strong: true })
/** Where each page's text starts and ends. */
const textBoxes = (pages: string[][]) => pages.map((lines, i) => ({ page: i + 1, top: 90 / PAGE.height, bottom: (100 + (lines.length - 1) * 14 + 3) / PAGE.height }))
/** Between a line and the next, where the backend cuts rows: the page from 0 plus how far down it. */
const below = (page: number, line: number) => page + (100 + line * 14 + 3.7) / PAGE.height
const row = (before: [number, number], after: [number, number], changeId: number | null = null) => ({ before: { from: before[0], to: before[1] }, after: { from: after[0], to: after[1] }, changeId })

const version = (versionNo: number, over: object = {}) => ({
  id: `v${versionNo}`, guidelineId: ID, versionNo, label: null, origin: 'website', archivedAt: null, preparing: false, sourceUrl: 'https://regulator.test/code.pdf', fileName: 'code.pdf',
  pageCount: versionNo === 1 ? 4 : 5, fileSize: 120_000, changeCounts: versionNo === 1 ? null : { added: 1, removed: 0, modified: 1, moved: 0 },
  reviewedAt: versionNo === 1 ? '2026-01-01T00:00:00Z' : null, createdBy: null, createdAt: `2026-0${versionNo}-01T09:00:00Z`, ...over,
})
const source = {
  guidelineId: ID, url: 'https://regulator.test/guidelines', mode: 'link', documentUrl: 'https://regulator.test/code.pdf', documentLabel: 'The code (PDF)',
  frequency: 'weekly', nextCheckAt: '2027-01-01T00:00:00Z', lastCheckedAt: '2026-02-01T09:00:00Z', lastStatus: 'new_version', lastDetail: 'The document changed. A new version was saved.',
}
const comparison = {
  before: version(1), after: version(2), unjudged: 1, canAsk: true, counts: { added: 1, removed: 0, modified: 1, moved: 0 },
  anchors: [{ before: 0.2, after: 0.2 }, { before: 0.9, after: 0.9 }, { before: 1.1, after: 2.1 }, { before: 1.9, after: 2.9 }, { before: 2.1, after: 3.1 }, { before: 3.9, after: 4.9 }],
  changes: [
    {
      id: 1, type: 'added', clause: null, parts: [{ op: 'added', text: 'A new page about location sharing.' }], before: null, after: { page: 2, text: 'A new page about location sharing.', rects: [lineBox(2, 0)] }, meaning: null,
      // In the older edition the page would come after the last line of page 1.
      carets: [{ side: 'before', page: 1, x: 340 / PAGE.width, y: (100 + 39 * 14 - 10) / PAGE.height, h: 13 / PAGE.height }],
    },
    {
      id: 2, type: 'modified', clause: '3.1',
      parts: [{ op: 'same', text: 'Accounts of children must be' }, { op: 'removed', text: 'reviewed.' }, { op: 'added', text: 'private.' }],
      before: { page: 3, text: 'Accounts of children must be reviewed.', rects: [lineBox(3, LINE)] },
      after: { page: 4, text: 'Accounts of children must be private.', rects: [lineBox(4, LINE)] },
      meaning: { direction: 'stricter', reason: 'It asks for private accounts, not only a review.', by: 'ai' },
      carets: [],
    },
  ],
  rows: [
    row([0, 1], [0, 1]),
    row([1, 1], [1, 2], 1), // the page only the newer edition has
    row([1, 2], [2, 3]),
    row([2, below(2, LINE - 1)], [3, below(3, LINE - 1)]),
    row([below(2, LINE - 1), below(2, LINE)], [below(3, LINE - 1), below(3, LINE)], 2), // the reworded line
    row([below(2, LINE), 4], [below(3, LINE), 5]),
  ],
  textBoxes: { before: textBoxes(oldPages), after: textBoxes(newPages) },
}

const update = {
  id: 's1', versionId: 'v2', kind: 'edit', itemId: `${ID}-a1`, reference: '3.1', category: 'Accounts', severity: 'major',
  changes: [{ clause: '3.1', before: 'Accounts of children must be reviewed.', after: 'Accounts of children must be private.', parts: comparison.changes[1].parts, direction: 'stricter', reason: 'It asks for private accounts, not only a review.' }],
  oldQuestion: 'Are accounts of children reviewed?', question: 'Are accounts of children private?', oldClauseText: 'Accounts of children must be reviewed.', clauseText: 'Accounts of children must be private.',
  writtenBy: 'ai', status: 'pending', decidedAt: null, createdAt: '2026-02-01T09:00:00Z',
}
const notice = { id: 'n1', kind: 'new_version', title: `New version of ${GUIDELINE.guidelineName}`, body: '1 added, 1 reworded.\n1 checklist update waits for your decision.', link: `/guidelines/${ID}/compare?from=v1&to=v2`, readAt: null as string | null, createdAt: '2026-02-01T09:00:00Z' }
const known = { guidelineId: ID, title: 'The online safety code', publisher: 'The Regulator', url: 'https://regulator.test/guidelines', words: ['online safety'], note: null }

const question = (itemId: string, itemDescription: string) => ({
  itemId, itemDescription, category: 'Accounts', severity: 'major', reference: '3.1', itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null,
})
const savedVersion = (id: string, number: string, changes: object | null) =>
  ({ id, number, createdAt: '2026-02-01T09:00:00Z', createdBy: 'Ada Admin', basedOn: { versionNo: 1, label: null, deleted: false }, restoredFrom: null, itemCount: 1, changes })

async function installTrackingStub(page: Page) {
  let checklist = { versions: [savedVersion('c10', '1.0', null)], draft: null as object | null, next: '1.1' }
  let draft = { current: '1.0', next: '1.1', items: [{ ...question('a1', 'Are accounts of children reviewed?'), status: 'same' }], removed: [], categories: ['Accounts'], changes: { added: 0, edited: 0, removed: 0 }, hasChanges: false }
  let updates = [update]
  let notices = [notice]
  const accepted: unknown[] = []
  let state = { source, versions: [version(2), version(1)], checks: [{ id: 'c1', trigger: 'schedule', status: 'new_version', detail: source.lastDetail, versionId: 'v2', checkedAt: source.lastCheckedAt }] }
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^\/api/, '')
    const at = `${request.method()} ${path}`
    if (at === 'GET /guidelines/items') return json(route, [])
    if (path.startsWith('/notifications')) {
      if (request.method() === 'POST') notices = notices.map((n) => ({ ...n, readAt: '2026-02-02T00:00:00Z' }))
      return json(route, { notifications: notices, unread: notices.filter((n) => n.readAt === null).length })
    }
    const own = [`/guidelines/${ID}/versions`, `/guidelines/${ID}/compare`, `/guidelines/${ID}/checklist-updates`, `/guidelines/${ID}/checklist-versions`, `/guidelines/${ID}/checklist-draft`]
    if (!path.includes('tracking') && !own.some((start) => path.startsWith(start))) return route.fallback()
    if (at === 'GET /guideline-tracking/known-sources') return json(route, [known])
    if (at === `GET /guidelines/${ID}/checklist-versions`) return json(route, checklist)
    if (at === `GET /guidelines/${ID}/checklist-draft`) return json(route, draft)
    if (at === `PATCH /guidelines/${ID}/checklist-draft/items/a1`) {
      const { itemDescription } = request.postDataJSON() as { itemDescription: string }
      draft = { ...draft, items: [{ ...question('a1', itemDescription), status: 'edited' }], changes: { added: 0, edited: 1, removed: 0 }, hasChanges: true }
      return json(route, draft)
    }
    if (at === `POST /guidelines/${ID}/checklist-draft/save`) {
      checklist = { versions: [savedVersion('c11', '1.1', { added: 0, edited: 1, removed: 0 }), ...checklist.versions], draft: null, next: '1.2' }
      draft = { ...draft, current: '1.1', next: '1.2', items: draft.items.map((i) => ({ ...i, status: 'same' })), changes: { added: 0, edited: 0, removed: 0 }, hasChanges: false }
      return json(route, { saved: { id: 'c11', number: '1.1' }, list: checklist })
    }
    if (at === `GET /guidelines/${ID}/checklist-updates`) return json(route, { suggestions: updates })
    if (at === `POST /guidelines/${ID}/checklist-updates`) return json(route, { found: updates.length, problem: null, suggestions: updates })
    if (at === `POST /guidelines/${ID}/checklist-updates/s1/accept`) {
      accepted.push(request.postDataJSON())
      updates = updates.map((u) => ({ ...u, status: 'accepted', decidedAt: '2026-02-03T00:00:00Z' }))
      return json(route, { suggestions: updates })
    }
    if (at === `POST /guidelines/${ID}/compare/explain`) {
      const changes = comparison.changes.map((c) => ({ ...c, meaning: c.meaning ?? { direction: 'stricter', reason: 'It adds a page of duties.', by: 'ai' } }))
      return json(route, { ...comparison, changes, unjudged: 0, problem: null })
    }
    if (at === 'GET /guideline-tracking') {
      const unreviewed = state.versions.some((v) => v.reviewedAt === null)
      return json(route, [{ guidelineId: ID, versionCount: 2, latestVersionNo: 2, latestLabel: null, tracked: true, url: source.url, frequency: source.frequency, nextCheckAt: source.nextCheckAt, lastStatus: 'new_version', lastDetail: source.lastDetail, lastCheckedAt: source.lastCheckedAt, unreviewed, pendingUpdates: updates.filter((u) => u.status === 'pending').length }])
    }
    if (at === `GET /guidelines/${ID}/tracking`) return json(route, state)
    if (at === `GET /guidelines/${ID}/compare`) return json(route, comparison)
    if (at === `GET /guidelines/${ID}/versions/v1/file`) return route.fulfill({ contentType: 'application/pdf', body: pdf(oldPages) })
    if (at === `GET /guidelines/${ID}/versions/v2/file`) return route.fulfill({ contentType: 'application/pdf', body: pdf(newPages) })
    if (at === `PATCH /guidelines/${ID}/versions/v2`) {
      state = { ...state, versions: [version(2, { reviewedAt: '2026-02-02T00:00:00Z' }), version(1)] }
      return json(route, { state })
    }
    return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"unstubbed"}' })
  })
  return { accepted }
}

/** How much of a place on a page is printed on, read from the drawing itself. */
async function inkUnder(page: Page, mark: Locator): Promise<number> {
  const box = (await mark.boundingBox())!
  return page.evaluate(({ x, y, width, height }) => {
    const canvas = document.elementsFromPoint(x + width / 2, y + height / 2).find((e): e is HTMLCanvasElement => e instanceof HTMLCanvasElement)!
    const at = canvas.getBoundingClientRect()
    const scale = canvas.width / at.width
    const { data } = canvas.getContext('2d')!.getImageData((x - at.x) * scale, (y - at.y) * scale, width * scale, height * scale)
    let dark = 0
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] < 128) dark += 1
    return dark / (data.length / 4)
  }, box)
}

const pane = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const linedUp = (page: Page) => page.getByRole('region', { name: 'Both versions, lined up' })
/** One side of one row of the lined-up view. */
const column = (page: Page, row: number, side: 'before' | 'after') => linedUp(page).locator(`[data-row="${row}"] [data-side="${side}"]`)
const wholePages = (page: Page) => page.getByRole('button', { name: 'Whole pages' }).click()
const isInside = async (inner: Locator, outer: Locator) => {
  const [a, b] = [await inner.boundingBox(), await outer.boundingBox()]
  return !!a && !!b && a.y >= b.y && a.y + a.height <= b.y + b.height
}

let problems: string[]
test.beforeEach(async ({ page }) => {
  problems = []
  page.on('pageerror', (err) => problems.push(err.message))
  page.on('console', (message) => message.type() === 'error' && !/fonts\.g|ERR_NAME_NOT_RESOLVED|WebSocket/.test(message.text() + message.location().url) && problems.push(`${message.text()} ${message.location().url}`))
})
test.afterEach(() => expect(problems).toEqual([]))

test('a new version is flagged in the library, opens in the history and can be marked as reviewed', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, ADMIN)
  await page.goto('/guidelines')
  const link = page.getByRole('link', { name: `Versions of ${GUIDELINE.guidelineName}` })
  await expect(link).toContainText('New version')
  await link.click()
  const versions = page.getByRole('list', { name: 'Versions', exact: true })
  await expect(versions.getByRole('listitem', { name: 'Checklist v1.0' })).toBeVisible()
  await expect(versions.locator(':scope > li')).toHaveCount(2)
  await page.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(page.getByRole('region', { name: 'New version' })).toHaveCount(0)
  await page.getByRole('button', { name: 'View version 1' }).click()
  await expect(page.getByRole('dialog').locator('[data-page="1"][data-status="drawn"]')).toBeVisible()
})

for (const width of [390, 820, 1024, 1280]) {
  test(`the library leaves room for the guideline's name at ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await installCoreStub(page)
    await installTrackingStub(page)
    await seedCoreSession(page, ADMIN)
    await page.goto('/guidelines')
    const row = page.getByRole('button', { name: new RegExp(GUIDELINE.guidelineName) }).first()
    const versions = page.getByRole('link', { name: /^Versions of .*New version$/ })
    await expect(versions).toBeVisible()
    const name = row.getByTitle(GUIDELINE.guidelineName)
    const room = await name.evaluate((el) => el.parentElement?.getBoundingClientRect().width ?? 0)
    expect(room).toBeGreaterThan(width < 640 ? 250 : 280)
    // On a phone the buttons sit on their own line under the name; wider screens keep one line.
    const [nameBox, linkBox] = [(await name.boundingBox())!, (await versions.boundingBox())!]
    if (width < 640) expect(linkBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height)
    else expect(linkBox.y).toBeLessThan(nameBox.y + nameBox.height)
  })
}

for (const width of [390, 1024]) {
  test(`below 1280 wide the library shows the number of versions next to the history icon (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await installCoreStub(page)
    await installTrackingStub(page)
    const quiet = { guidelineId: ID, versionCount: 2, latestVersionNo: 2, latestLabel: null, tracked: true, url: source.url, frequency: source.frequency, nextCheckAt: source.nextCheckAt, lastStatus: 'new_version', lastDetail: source.lastDetail, lastCheckedAt: source.lastCheckedAt, unreviewed: false, pendingUpdates: 0 }
    await page.route((url) => url.pathname === '/api/guideline-tracking', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([quiet]) }))
    await seedCoreSession(page, ADMIN)
    await page.goto('/guidelines')
    const link = page.getByRole('link', { name: `Versions of ${GUIDELINE.guidelineName}`, exact: true })
    await expect(link.getByText('2', { exact: true })).toBeVisible()
  })
}

test('with whole pages both documents are drawn, and a change is marked on the words it is about', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, HEAD)
  await page.goto(`/guidelines/${ID}/compare?from=v1&to=v2`)
  await wholePages(page)
  const [older, newer] = [pane(page, 'Version 1'), pane(page, 'Version 2')]
  await expect(older.locator('[data-page="1"][data-status="drawn"]')).toBeVisible()
  await expect(newer.locator('[data-page="1"][data-status="drawn"]')).toBeVisible()

  await page.getByRole('button', { name: 'Next change' }).click()
  await page.getByRole('button', { name: 'Next change' }).click()
  await expect(page.getByTestId('position')).toHaveText('2 of 2')
  for (const [side, pageNo] of [[older, 3], [newer, 4]] as const) {
    await expect(side.locator(`[data-page="${pageNo}"][data-status="drawn"]`)).toBeVisible()
    const mark = side.locator('[data-change="2"] span')
    expect(await isInside(mark, side)).toBe(true)
    expect(await inkUnder(page, mark)).toBeGreaterThan(0.05)
  }
})

test('with whole pages scrolling one document brings the other to the same text, past a page only one of them has', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, HEAD)
  await page.goto(`/guidelines/${ID}/compare?from=v1&to=v2`)
  await wholePages(page)
  const [older, newer] = [pane(page, 'Version 1'), pane(page, 'Version 2')]
  await expect(older.locator('[data-page="1"][data-status="drawn"]')).toBeVisible()
  await expect(newer.locator('[data-page="1"][data-status="drawn"]')).toBeVisible()
  await expect(page.getByTestId('position')).toHaveText('2 changes')
  const topOf = (side: Locator) => side.evaluate((e) => e.scrollTop)

  await older.hover()
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 150)
  await expect.poll(() => topOf(newer)).toBeGreaterThan((await topOf(older)) + 300)

  await page.getByRole('checkbox', { name: 'Scroll together' }).uncheck()
  const left = await topOf(newer)
  await page.mouse.wheel(0, -600)
  await page.waitForTimeout(300)
  expect(await topOf(newer)).toBe(left)
})

test('on a phone with whole pages one document shows at a time, and picking a change opens it on the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, HEAD)
  await page.goto(`/guidelines/${ID}/compare?from=v1&to=v2`)
  await wholePages(page)
  await expect(pane(page, 'Version 2')).toBeVisible()
  await expect(pane(page, 'Version 1')).toBeHidden()
  await page.getByRole('button', { name: 'Changes (2)' }).click()
  await expect(page.getByRole('tab', { name: 'Rule changes (2)' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'Wording changes (0)' })).toBeVisible()
  await page.getByRole('list', { name: 'Rule changes' }).getByRole('button').first().click()
  const newer = pane(page, 'Version 2')
  await expect(newer.locator('[data-change="2"] span')).toBeVisible()
  await expect.poll(() => isInside(newer.locator('[data-change="2"] span'), newer)).toBe(true)
  await page.getByRole('button', { name: 'Older', exact: true }).click()
  const older = pane(page, 'Version 1')
  await expect.poll(() => isInside(older.locator('[data-change="2"] span'), older)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('the versions open lined up: a gap where the older one lacks a page, and the text after it level', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, HEAD)
  await page.goto(`/guidelines/${ID}/compare?from=v1&to=v2`)
  await expect(page.getByRole('button', { name: 'Lined up' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox', { name: 'Scroll together' })).toHaveCount(0)
  await expect(column(page, 0, 'before').locator('[data-slice="1"][data-status="drawn"]')).toBeVisible()
  await expect(column(page, 0, 'after').locator('[data-slice="1"][data-status="drawn"]')).toBeVisible()

  // Opposite the page only the newer edition has, the older side has a green gap as tall as that page, which says so.
  const gap = column(page, 1, 'before').locator('[data-gap="added"]')
  await expect(gap).toContainText('Added in the newer version')
  const added = column(page, 1, 'after').locator('[data-slice="2"]')
  await expect(added).toHaveAttribute('data-status', 'drawn')
  expect(Math.abs((await gap.boundingBox())!.height - ((await added.boundingBox())!.height + 24))).toBeLessThan(2)

  // The older edition marks where the page would go: after the last line of its page 1.
  await expect(column(page, 0, 'before').locator('[data-caret="1"]')).toBeVisible()

  // After the gap, page 2 of the older edition and page 3 of the newer start level.
  const [left, right] = [column(page, 2, 'before').locator('[data-slice="2"]'), column(page, 2, 'after').locator('[data-slice="3"]')]
  await left.scrollIntoViewIfNeeded()
  await expect(left).toHaveAttribute('data-status', 'drawn')
  expect(Math.abs((await left.boundingBox())!.y - (await right.boundingBox())!.y)).toBeLessThan(1)
})

test('picking the reworded change lined up brings it to the reading line, level and on the printed words', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, HEAD)
  await page.goto(`/guidelines/${ID}/compare?from=v1&to=v2`)
  await expect(column(page, 0, 'after').locator('[data-slice="1"][data-status="drawn"]')).toBeVisible()
  await page.getByRole('button', { name: 'Next change' }).click()
  await page.getByRole('button', { name: 'Next change' }).click()
  await expect(page.getByTestId('position')).toHaveText('2 of 2')
  const view = linedUp(page)
  const marks = (['before', 'after'] as const).map((side) => column(page, 4, side).locator('[data-change="2"] span'))
  for (const side of ['before', 'after'] as const) await expect(column(page, 4, side).locator('[data-slice][data-status="drawn"]')).toBeVisible()
  const [old, now, box] = [await marks[0].boundingBox(), await marks[1].boundingBox(), await view.boundingBox()]
  expect(Math.abs(old!.y - now!.y)).toBeLessThan(1)
  expect(Math.abs(old!.y - (box!.y + box!.height * 0.3))).toBeLessThan(24)
  for (const mark of marks) {
    expect(await isInside(mark, view)).toBe(true)
    expect(await inkUnder(page, mark)).toBeGreaterThan(0.05)
  }
})

test('on a phone the versions line up one at a time, with the gap in the older one, and switching keeps the place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, HEAD)
  await page.goto(`/guidelines/${ID}/compare?from=v1&to=v2`)
  const view = linedUp(page)
  await expect(column(page, 0, 'after').locator('[data-slice="1"][data-status="drawn"]')).toBeVisible()
  await expect(view.locator('[data-side="before"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Older', exact: true }).click()
  await expect(view.locator('[data-side="after"]')).toHaveCount(0)
  await expect(column(page, 1, 'before').locator('[data-gap="added"]')).toContainText('Added in the newer version')

  await view.evaluate((e) => { e.scrollTop = 900 })
  await expect.poll(() => view.evaluate((e) => e.scrollTop)).toBe(900)
  await page.getByRole('button', { name: 'Newer', exact: true }).click()
  await expect(view.locator('[data-side="after"]').first()).toBeVisible()
  expect(await view.evaluate((e) => e.scrollTop)).toBe(900)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('a notice leads to the comparison, which explains the changes, and on to the checklist update', async ({ page }) => {
  await installCoreStub(page)
  const stub = await installTrackingStub(page)
  await seedCoreSession(page, ADMIN)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Notifications, 1 unread' }).click()
  await page.getByRole('dialog', { name: 'Notifications' }).getByRole('link', { name: /New version of/ }).click()
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Rule changes (2)' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: 'Explain 1 change with AI' }).click()
  await expect(page.getByRole('list', { name: 'Rule changes' })).toContainText('It adds a page of duties.')
  await expect(page.getByRole('list', { name: 'Not checked yet' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Find checklist updates' }).click()
  const card = page.getByRole('article', { name: /Change item 3\.1/ })
  await expect(card.getByLabel('New question')).toHaveValue('Are accounts of children private?')
  await card.getByLabel('New question').fill('Is every account of a child private?')
  await card.getByRole('button', { name: 'Update the checklist' }).click()
  await expect(page.getByRole('status')).toContainText('Added to your draft.')
  expect(stub.accepted).toEqual([{ question: 'Is every account of a child private?' }])
})

test('an admin edits a checklist question and saves it as checklist v1.1', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, ADMIN)
  await page.goto(`/guidelines/${ID}/versions`)
  await page.getByRole('region', { name: 'Checklist' }).getByRole('link', { name: 'Edit checklist' }).click()
  await expect(page.getByRole('heading', { name: 'Edit checklist' })).toBeVisible()
  await page.getByRole('listitem', { name: 'Are accounts of children reviewed?' }).getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit question' })
  await dialog.getByLabel('Question').fill('Are accounts of children private?')
  await dialog.getByRole('button', { name: 'Save to draft' }).click()
  const bar = page.getByRole('region', { name: 'Unsaved changes' })
  await expect(bar).toContainText('1 edited')
  await bar.getByRole('button', { name: 'Save as v1.1' }).click()
  await page.getByRole('dialog', { name: 'Save checklist v1.1?' }).getByRole('button', { name: 'Save v1.1' }).click()
  await expect(page.getByRole('status')).toHaveText('Saved checklist v1.1.')
  await expect(page.getByText(/the library uses v1\.1/)).toBeVisible()
})

for (const width of [390, 820, 1440]) {
  test(`the websites, the updates and the notices fit a screen ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await installCoreStub(page)
    await installTrackingStub(page)
    await seedCoreSession(page, ADMIN)
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.goto('/guidelines/websites')
    await expect(page.getByRole('listitem', { name: GUIDELINE.guidelineName })).toContainText('regulator.test')
    await fits()
    await page.getByRole('button', { name: /^Notifications/ }).click()
    const panel = page.getByRole('dialog', { name: 'Notifications' })
    await expect(panel.getByRole('link')).toBeVisible()
    const box = (await panel.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    await page.goto(`/guidelines/${ID}/updates`)
    await expect(page.getByRole('article')).toHaveCount(1)
    await fits()
    await page.goto(`/guidelines/${ID}/versions`)
    await expect(page.getByRole('region', { name: 'Checklist updates' })).toContainText('1 checklist update waits')
    await fits()
  })
}

test('a link from an email opens after the sign-in', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await page.goto(`/guidelines/${ID}/versions?upload=1`)
  await page.getByLabel('Email').fill(ADMIN.userEmail)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page.getByRole('dialog', { name: 'Upload new version' })).toBeVisible()
})
