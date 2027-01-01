import { expect, test, type Page, type Route } from '@playwright/test'
import { buildPdf, textPage } from '../../../backend/tests/fixtures/simplePdf'
import { ADMIN, GUIDELINE, installCoreStub, seedCoreSession } from './coreStub'
import { version } from './trackingStub'

// Adding a website on the Websites page: by linking a guideline already in the library, or by creating one.
// The backend is stubbed: what the server does with the address is tested in the backend.

const OTHER = { ...GUIDELINE, guidelineId: 'g-other', guidelineName: 'Privacy Rules', shortName: 'PR' }
const NEW_PDF = 'https://new-regulator.test/code.pdf'
const REFUSING_PAGE = 'https://closed-regulator.test/codes'
const DEEPER_PAGE = 'https://new-regulator.test/industry/basic-online-safety-expectations'
const DEEPER_PDF = 'https://new-regulator.test/files/bose-regulatory-guidance.pdf'
/** A typed page with no PDF of its own: the guidance is on the page it links to. */
const DEEPER_PREVIEW = {
  kind: 'page', url: DEEPER_PAGE, title: 'Basic Online Safety Expectations', suggestedUrl: DEEPER_PDF, unopened: 1,
  documents: [
    { url: DEEPER_PDF, label: 'BOSE regulatory guidance', foundOn: { url: 'https://new-regulator.test/industry/regulatory-guidance', title: 'Regulatory guidance' } },
    // Related documents on other linked pages: more than 3, so they start folded away.
    ...[1, 2, 3, 4, 5].map((n) => ({ url: `https://new-regulator.test/files/related-${n}.pdf`, label: `Related document ${n}`, foundOn: { url: `https://new-regulator.test/related-${n}`, title: `Related page ${n}` } })),
  ],
}

const row = (guidelineId: string, tracked: boolean, hasPdf = tracked) => ({
  guidelineId, versionCount: hasPdf ? 1 : 0, latestVersionNo: hasPdf ? 1 : null, latestLabel: null, tracked, url: tracked ? 'https://regulator.test/code.pdf' : null,
  frequency: tracked ? 'weekly' : null, nextCheckAt: null, lastStatus: tracked ? 'first_version' : null, lastDetail: null, lastCheckedAt: tracked ? '2026-12-01T09:00:00Z' : null,
  unreviewed: false, waitingPdfs: 0,
})
const done = (guidelineId: string) => ({
  guidelineId,
  check: { id: 'c1', trigger: 'manual', status: 'first_version', detail: 'First version saved. Later checks are compared with it.', versionId: 'v1', checkedAt: '2026-12-21T09:00:00Z' },
  state: { source: null, versions: [], checks: [] },
})

const UPLOADED = version(1, { guidelineId: 'g-pdf', origin: 'upload', sourceUrl: null })
const ownState = (guidelineId: string) => ({ source: null, versions: guidelineId === 'g-pdf' ? [UPLOADED] : [], checks: [] })

/** Starts with nothing tracked, or with the first guideline tracked. Saving adds the guideline to the list. */
async function installWebsitesStub(page: Page, start: 'empty' | 'one') {
  const library = [GUIDELINE, OTHER] as { guidelineId: string; guidelineName: string }[]
  const tracked = new Set(start === 'one' ? [GUIDELINE.guidelineId] : [])
  const uploaded = new Set<string>()
  const sent: { at: string; body: unknown }[] = []
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const at = `${request.method()} ${new URL(request.url()).pathname.replace(/^\/api/, '')}`
    if (request.method() === 'POST' || request.method() === 'PUT') sent.push({ at, body: request.headers()['content-type']?.includes('json') ? request.postDataJSON() : null })
    if (at === 'GET /guidelines') return json(route, library.map((g) => ({ ...GUIDELINE, ...g, itemCount: 4 })))
    if (at === 'GET /guideline-tracking') return json(route, library.map((g) => row(g.guidelineId, tracked.has(g.guidelineId), tracked.has(g.guidelineId) || uploaded.has(g.guidelineId))))
    if (at === 'GET /guideline-tracking/known-sources') return json(route, [])
    if (at === `POST /guidelines/${OTHER.guidelineId}/tracking/preview`) return json(route, { kind: 'pdf', url: request.postDataJSON().url, pageCount: 3 })
    if (at === `PUT /guidelines/${OTHER.guidelineId}/tracking`) {
      tracked.add(OTHER.guidelineId)
      return json(route, done(OTHER.guidelineId))
    }
    if (at === 'POST /guideline-tracking/preview') {
      const { url } = request.postDataJSON()
      if (url === REFUSING_PAGE) return json(route, { kind: 'blocked', url, problem: 'refused', reason: 'The website refuses automated visits (HTTP 403).' })
      return json(route, url === DEEPER_PAGE ? DEEPER_PREVIEW : { kind: 'pdf', url, pageCount: 3 })
    }
    if (at === 'POST /guideline-tracking/guidelines') {
      library.push({ guidelineId: 'g-new', guidelineName: request.postDataJSON().name })
      tracked.add('g-new')
      return json(route, done('g-new'), 201)
    }
    if (at === 'POST /guideline-tracking/guidelines/from-pdf') {
      library.push({ guidelineId: 'g-pdf', guidelineName: new URL(request.url()).searchParams.get('name')! })
      uploaded.add('g-pdf')
      return json(route, { guidelineId: 'g-pdf', version: UPLOADED, state: ownState('g-pdf') }, 201)
    }
    const own = /^GET \/guidelines\/([^/]+)\/(tracking|found-pdfs|checklist-versions|checklist-update)$/.exec(at)
    if (own) {
      return json(route, { tracking: ownState(own[1]), 'found-pdfs': { foundPdfs: [] }, 'checklist-versions': { versions: [], draft: null, next: '1.0' }, 'checklist-update': { update: null } }[own[2]])
    }
    if (at.startsWith('GET /notifications')) return json(route, { notifications: [], unread: 0 })
    return route.fallback()
  })
  return { sent }
}

async function openPage(page: Page, start: 'empty' | 'one') {
  await installCoreStub(page)
  const stub = await installWebsitesStub(page, start)
  await seedCoreSession(page, ADMIN)
  await page.goto('/guidelines/websites')
  return stub
}

let problems: string[]
test.beforeEach(async ({ page }) => {
  problems = []
  page.on('pageerror', (err) => problems.push(err.message))
  page.on('console', (message) => message.type() === 'error' && !/fonts\.g|ERR_NAME_NOT_RESOLVED|WebSocket/.test(message.text() + message.location().url) && problems.push(message.text()))
})
test.afterEach(() => expect(problems).toEqual([]))

test('links a guideline in the library to its website', async ({ page }) => {
  const stub = await openPage(page, 'one')
  await expect(page.getByRole('region', { name: 'Tracked websites' }).getByRole('listitem')).toHaveCount(1)
  await page.getByRole('button', { name: 'Add website' }).click()
  const add = page.getByRole('dialog', { name: 'Add website' })
  await add.getByLabel('Guideline', { exact: true }).selectOption({ label: OTHER.guidelineName })
  await add.getByRole('button', { name: 'Next' }).click()
  const track = page.getByRole('dialog', { name: 'Track a web address' })
  await track.getByLabel('Web address').fill('https://regulator.test/privacy.pdf')
  await track.getByRole('button', { name: 'Open address' }).click()
  await track.getByRole('button', { name: 'Start tracking' }).click()
  await expect(page.getByRole('status')).toContainText(`${OTHER.guidelineName}: First version saved.`)
  await expect(page.getByRole('listitem', { name: OTHER.guidelineName })).toBeVisible()
  expect(stub.sent.map((s) => s.at)).toEqual([`POST /guidelines/${OTHER.guidelineId}/tracking/preview`, `PUT /guidelines/${OTHER.guidelineId}/tracking`])
})

test('creates a guideline of my own from its website', async ({ page }) => {
  const stub = await openPage(page, 'empty')
  await expect(page.getByText('No website is tracked yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Add website' }).click()
  const add = page.getByRole('dialog', { name: 'Add website' })
  await add.getByRole('radio', { name: 'Create my own' }).check()
  await add.getByLabel('Name of the guideline').fill('Youth Platform Code')
  await add.getByRole('button', { name: 'Next' }).click()
  const track = page.getByRole('dialog', { name: 'Track a web address' })
  await expect(track.getByLabel('Web address')).toBeFocused()
  await track.getByLabel('Web address').fill(NEW_PDF)
  await track.getByRole('button', { name: 'Open address' }).click()
  await track.getByRole('button', { name: 'Start tracking' }).click()
  await expect(page.getByRole('status')).toContainText('Youth Platform Code is added. First version saved.')
  await expect(page.getByRole('listitem', { name: 'Youth Platform Code' })).toBeVisible()
  expect(stub.sent.at(-1)).toEqual({ at: 'POST /guideline-tracking/guidelines', body: { name: 'Youth Platform Code', url: NEW_PDF, mode: 'file', frequency: 'weekly' } })
})

for (const width of [390, 768, 1280]) {
  const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

  test(`skips the website and creates a guideline from its PDF, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const stub = await openPage(page, 'one')
    await page.getByRole('button', { name: 'Add website' }).click()
    const add = page.getByRole('dialog', { name: 'Add website' })
    await add.getByRole('radio', { name: 'Create my own' }).check()
    await add.getByLabel('Name of the guideline').fill('Closed code')
    await add.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('dialog', { name: 'Track a web address' }).getByRole('button', { name: 'Skip, and upload the PDF' }).click()
    const form = page.getByRole('dialog', { name: 'Upload the PDF' })
    await expect(form.getByText('Closed code')).toBeVisible()
    await form.getByLabel(/PDF file/).setInputFiles({ name: 'code.pdf', mimeType: 'application/pdf', buffer: buildPdf([textPage(['1.1 A rule.'])]) })
    await fits(page)
    await form.getByRole('button', { name: 'Create guideline' }).click()
    await expect(page).toHaveURL(/\/guidelines\/g-pdf\/versions$/)
    await expect(page.getByText('Closed code').first()).toBeVisible()
    await expect(page.getByText('Version 1').first()).toBeVisible()
    expect(stub.sent.map((s) => s.at)).toEqual(['POST /guideline-tracking/guidelines/from-pdf'])

    await page.goto('/guidelines/websites')
    await expect(page.getByRole('listitem', { name: 'Closed code' })).toHaveCount(0)
    await page.getByRole('button', { name: /^No website/ }).click()
    const own = page.getByRole('listitem', { name: 'Closed code' })
    await expect(own.getByText('Not checked automatically')).toBeVisible()
    await fits(page)
    await own.getByRole('link', { name: 'Upload new version of Closed code' }).click()
    await expect(page.getByRole('dialog', { name: 'Upload new version' })).toBeVisible()
  })

  test(`skips to the upload of a guideline in the library, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const stub = await openPage(page, 'one')
    await page.getByRole('button', { name: 'Add website' }).click()
    const add = page.getByRole('dialog', { name: 'Add website' })
    await add.getByLabel('Guideline', { exact: true }).selectOption({ label: OTHER.guidelineName })
    await add.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('dialog', { name: 'Track a web address' }).getByRole('link', { name: 'Skip, and upload the PDF' }).click()
    await expect(page.getByRole('dialog', { name: 'Upload new version' })).toBeVisible()
    await fits(page)
    expect(stub.sent).toEqual([])
  })
}

for (const width of [390, 820, 1440]) {
  test(`tracks a PDF found one level below the typed page, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const stub = await openPage(page, 'empty')
    await page.getByRole('button', { name: 'Add website' }).click()
    const add = page.getByRole('dialog', { name: 'Add website' })
    await add.getByRole('radio', { name: 'Create my own' }).check()
    await add.getByLabel('Name of the guideline').fill('BOSE guidance')
    await add.getByRole('button', { name: 'Next' }).click()
    const track = page.getByRole('dialog', { name: 'Track a web address' })
    await track.getByLabel('Web address').fill(DEEPER_PAGE)
    await track.getByRole('button', { name: 'Open address' }).click()
    await expect(track.getByRole('radio', { name: /BOSE regulatory guidance/ })).toBeChecked()
    await expect(track.getByText('on Regulatory guidance', { exact: true })).toBeVisible()
    await expect(track.getByText('1 linked page could not be opened.')).toBeVisible()
    await expect(track.getByRole('radio', { name: /Related document/ })).toHaveCount(0)
    const more = track.getByRole('button', { name: 'Show 5 more from linked pages' })
    await expect(more).toBeVisible()
    const box = await more.boundingBox()
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
    await more.click()
    await expect(track.getByRole('radio', { name: /Related document/ })).toHaveCount(5)
    await expect(track.getByRole('radio', { name: /BOSE regulatory guidance/ })).toBeChecked()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await track.getByRole('button', { name: 'Start tracking' }).click()
    await expect(page.getByRole('listitem', { name: 'BOSE guidance' })).toBeVisible()
    expect(stub.sent.at(-1)).toEqual({ at: 'POST /guideline-tracking/guidelines', body: { name: 'BOSE guidance', url: DEEPER_PAGE, mode: 'link', documentUrl: DEEPER_PDF, frequency: 'weekly' } })
  })

  test(`a website that refuses the app is not added, and says why, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const stub = await openPage(page, 'empty')
    await page.getByRole('button', { name: 'Add website' }).click()
    const add = page.getByRole('dialog', { name: 'Add website' })
    await add.getByRole('radio', { name: 'Create my own' }).check()
    await add.getByLabel('Name of the guideline').fill('Closed code')
    await add.getByRole('button', { name: 'Next' }).click()
    const track = page.getByRole('dialog', { name: 'Track a web address' })
    await track.getByLabel('Web address').fill(REFUSING_PAGE)
    await track.getByRole('button', { name: 'Open address' }).click()
    await expect(track.getByRole('alert')).toContainText('It was not added')
    await expect(track.getByRole('alert')).toContainText('The website refuses automated visits (HTTP 403).')
    await expect(track.getByRole('button', { name: 'Start tracking' })).toHaveCount(0)
    expect(stub.sent.map((s) => s.at)).toEqual(['POST /guideline-tracking/preview'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })

  test(`the empty page and the dialog fit a screen ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await openPage(page, 'empty')
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expect(page.getByText('No website is tracked yet.')).toBeVisible()
    await fits()
    await page.getByRole('button', { name: 'Add website' }).click()
    const add = page.getByRole('dialog', { name: 'Add website' })
    await add.getByRole('radio', { name: 'Create my own' }).check()
    const box = (await add.boundingBox())!
    expect([box.x >= 0, box.x + box.width <= width]).toEqual([true, true])
    await fits()
  })
}
