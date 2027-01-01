import { expect, test, type Locator, type Page } from '@playwright/test'
import { HEAD } from './stubApi'
import { ADMIN, GUIDELINE, installCoreStub, PASSWORD, seedCoreSession } from './coreStub'
import { ID, installTrackingStub, source } from './trackingStub'

// Browser checks for guideline tracking: the version history, and two real PDFs drawn side by side with their changes.
// The backend is stubbed. What it finds on a website, and how it compares, is tested in the backend.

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
    const quiet = { guidelineId: ID, versionCount: 2, latestVersionNo: 2, latestLabel: null, tracked: true, url: source.url, frequency: source.frequency, nextCheckAt: source.nextCheckAt, lastStatus: 'new_version', lastDetail: source.lastDetail, lastCheckedAt: source.lastCheckedAt, unreviewed: false, waitingPdfs: 0 }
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
  await page.getByRole('button', { name: 'Next change' }).click()
  await page.getByRole('button', { name: 'Next change' }).click()
  const newer = pane(page, 'Version 2')
  await expect(newer.locator('[data-change="2"] span')).toBeVisible()
  await expect.poll(() => isInside(newer.locator('[data-change="2"] span'), newer)).toBe(true)
  await page.getByRole('button', { name: 'Show in the older version' }).click()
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
  // Only what is near the screen is drawn, so scroll towards it first.
  await linedUp(page).evaluate((e) => { e.scrollTop = 1200 })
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

test('a notice leads to the comparison', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, ADMIN)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Notifications, 1 unread' }).click()
  await page.getByRole('dialog', { name: 'Notifications' }).getByRole('link', { name: /New version of/ }).click()
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
  await expect(page.getByTestId('position')).toHaveText('2 changes')
})

test('an admin edits a checklist question and saves it as checklist v1.1', async ({ page }) => {
  await installCoreStub(page)
  await installTrackingStub(page)
  await seedCoreSession(page, ADMIN)
  await page.goto(`/guidelines/${ID}/versions`)
  await page.getByRole('button', { name: 'Edit from v1.0' }).click()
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
  test(`the websites, the checklist and the notices fit a screen ${width} wide`, async ({ page }) => {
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
    // The address of the old suggestions page leads to the checklist.
    await page.goto(`/guidelines/${ID}/updates`)
    await expect(page.getByRole('heading', { name: 'Edit checklist' })).toBeVisible()
    await fits()
    await page.goto(`/guidelines/${ID}/versions`)
    await expect(page.getByRole('button', { name: 'Upload new version' })).toBeVisible()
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

for (const width of [390, 1280]) {
  test(`an admin links a guideline without questions to a library checklist, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await installCoreStub(page)
    await installTrackingStub(page)
    const TARGET = { ...GUIDELINE, guidelineId: '99999999-9999-4999-8999-999999999999', guidelineName: 'Dark patterns checklist', shortName: 'DP' }
    const linked: unknown[] = []
    // Registered last, so these answers come first.
    await page.route('**/api/**', async (route) => {
      const request = route.request()
      const at = `${request.method()} ${new URL(request.url()).pathname.replace(/^\/api/, '')}`
      const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      if (at === 'GET /guidelines') return json(linked.length ? [{ ...TARGET, itemCount: 158 }] : [{ ...GUIDELINE, itemCount: 0 }, { ...TARGET, itemCount: 158 }])
      if (at === `GET /guidelines/${ID}/tracking/link-candidates`) {
        return json({ blocked: null, candidates: [{ guidelineId: TARGET.guidelineId, guidelineName: TARGET.guidelineName, questionCount: 158, samePdfs: [1] }] })
      }
      if (at === `POST /guidelines/${ID}/tracking/link`) {
        linked.push(request.postDataJSON())
        return json({ guidelineId: TARGET.guidelineId })
      }
      // The page opens the library checklist next, which the stub only knows under the first id.
      return route.fallback({ url: request.url().replace(TARGET.guidelineId, ID) })
    })
    await seedCoreSession(page, ADMIN)
    await page.goto(`/guidelines/${ID}/versions`)
    await page.getByRole('button', { name: 'Link to a library checklist' }).click()
    const dialog = page.getByRole('dialog', { name: 'Link to a library checklist' })
    await dialog.getByLabel('Library checklist').selectOption(TARGET.guidelineId)
    const box = (await dialog.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    await dialog.getByRole('button', { name: 'Link' }).click()
    await expect(page).toHaveURL(new RegExp(`/guidelines/${TARGET.guidelineId}/versions$`))
    expect(linked).toEqual([{ into: TARGET.guidelineId }])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
