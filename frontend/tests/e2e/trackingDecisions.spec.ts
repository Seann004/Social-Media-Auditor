import { expect, test, type Page } from '@playwright/test'
import { ADMIN, GUIDELINE, installCoreStub, seedCoreSession } from './coreStub'
import { comparison, ID, installTrackingStub, type TrackingSeed } from './trackingStub'

// What an admin decides about a tracked guideline: how often it is checked, which found PDFs are used, an upload that
// looks wrong, the comparison, and an AI update of the checklist. Each flow at phone, tablet and desktop width.

const pdfFile = { name: 'other.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 stand-in') }

async function open(page: Page, width: number, path: string, seed?: TrackingSeed) {
  await page.setViewportSize({ width, height: 844 })
  await installCoreStub(page)
  const stub = await installTrackingStub(page, seed)
  await seedCoreSession(page, ADMIN)
  await page.goto(path)
  return stub
}
const versionsPath = `/guidelines/${ID}/versions`
const comparePath = `/guidelines/${ID}/compare?from=v1&to=v2`

let problems: string[]
/** Answers the page is meant to handle: the browser logs each refused request as an error. */
let expected: RegExp
test.beforeEach(async ({ page }) => {
  problems = []
  expected = /fonts\.g|ERR_NAME_NOT_RESOLVED|WebSocket/
  page.on('pageerror', (err) => problems.push(err.message))
  page.on('console', (message) => {
    const text = `${message.text()} ${message.location().url}`
    if (message.type() === 'error' && !expected.test(text)) problems.push(text)
  })
})
test.afterEach(() => expect(problems).toEqual([]))

for (const width of [390, 820, 1440]) {
  test.describe(`${width} wide`, () => {
    test.afterEach(async ({ page }) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    })

    test('changes how often a website is checked, and the choice stays after a reload', async ({ page }) => {
      const stub = await open(page, width, '/guidelines/websites')
      const often = page.getByLabel(`How often ${GUIDELINE.guidelineName} is checked`)
      await expect(often).toHaveValue('weekly')
      await often.selectOption('monthly')
      await expect(page.getByText(/^Next: .*2027/)).toContainText('Feb')
      expect(stub.sent.at(-1)).toEqual({ at: `PATCH /guidelines/${ID}/tracking`, body: { frequency: 'monthly' } })
      await page.goto(versionsPath)
      await expect(page.getByLabel('How often it is checked')).toHaveValue('monthly')
    })

    test('uses one PDF that a check found, sets another aside and brings it back', async ({ page }) => {
      const stub = await open(page, width, versionsPath)
      await page.getByRole('button', { name: 'Check now' }).click()
      await expect(page.getByRole('heading', { name: 'New PDFs found (2)' })).toBeVisible()
      const leaflet = page.getByRole('listitem', { name: 'Leaflet for parents' })
      await leaflet.getByRole('button', { name: 'Not this document' }).click()
      await expect(leaflet).toHaveCount(0)
      await page.getByRole('button', { name: '1 not this document' }).click()
      await leaflet.getByRole('button', { name: 'Bring back' }).click()
      await expect(page.getByRole('heading', { name: 'New PDFs found (2)' })).toBeVisible()

      const edition = page.getByRole('listitem', { name: 'The code, 2026 edition' })
      await expect(edition).toContainText('82% shared')
      await edition.getByRole('button', { name: 'Use as new version' }).click()
      await expect(edition).toHaveCount(0)
      await expect(page.getByRole('list', { name: 'Versions', exact: true }).locator(':scope > li')).toHaveCount(3)
      expect(stub.sent.at(-1)).toEqual({ at: `POST /guidelines/${ID}/found-pdfs/f1/use`, body: { as: 'newest' } })
    })

    test('a changed file at the tracked link waits, and becomes version 3 once it is used', async ({ page }) => {
      await open(page, width, versionsPath, { changedFile: true })
      const versions = page.getByRole('list', { name: 'Versions', exact: true }).locator(':scope > li')
      await page.getByRole('button', { name: 'Check now' }).click()
      await expect(page.getByRole('heading', { name: 'New PDFs found (1)' })).toBeVisible()
      await expect(page.getByText('A changed file waits for your decision.').first()).toBeVisible()
      await expect(page.getByText('No new version').first()).toBeVisible()
      await expect(versions).toHaveCount(2)
      await page.getByRole('listitem', { name: 'code.pdf' }).getByRole('button', { name: 'Use as new version' }).click()
      await expect(versions).toHaveCount(3)
      await expect(page.getByRole('heading', { name: /New PDFs found/ })).toHaveCount(0)
    })

    test('asks first when an uploaded PDF looks like another document', async ({ page }) => {
      expected = /fonts\.g|ERR_NAME_NOT_RESOLVED|WebSocket|409/
      await open(page, width, versionsPath)
      await page.getByRole('button', { name: 'Upload new version' }).click()
      const dialog = page.getByRole('dialog', { name: 'Upload new version' })
      await dialog.getByLabel(/^PDF file/).setInputFiles(pdfFile)
      await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
      await expect(dialog.getByRole('alert')).toContainText('Only 12% of version 2 is in this PDF.')
      await dialog.getByRole('button', { name: 'Upload anyway' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByRole('list', { name: 'Versions', exact: true }).locator(':scope > li')).toHaveCount(3)
    })

    test('a largely rewritten edition opens as two whole documents', async ({ page }) => {
      await open(page, width, comparePath, { comparison: { inPlace: 0.2 } })
      await expect(page.getByText('This guideline was largely rewritten.')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Whole pages' })).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('[data-page="1"][data-status="drawn"]:visible').first()).toBeVisible()
      await page.getByRole('button', { name: 'Lined up' }).click()
      await expect(page.getByRole('region', { name: 'Both versions, lined up' })).toBeVisible()
    })

    test('updates the checklist with AI, reviews it and saves it as v2.0', async ({ page }) => {
      const stub = await open(page, width, versionsPath)
      await page.getByRole('button', { name: 'Update checklist with AI' }).click()
      const dialog = page.getByRole('dialog', { name: 'Update checklist with AI' })
      await expect(dialog.getByLabel('The checklist was made from')).toHaveValue('v1')
      await expect(dialog).toContainText('$0.60 to $2.50')
      await dialog.getByRole('button', { name: 'Start update' }).click()
      await expect(page.getByText('Update running. You can leave this page.')).toBeVisible()
      expect(stub.sent.at(-1)).toEqual({ at: `POST /guidelines/${ID}/checklist-update`, body: { kind: 'update', fromVersionId: 'v1', toVersionId: 'v2' } })
      await page.getByRole('link', { name: 'Review changes' }).click({ timeout: 20_000 })

      const bar = page.getByRole('region', { name: 'Unsaved changes' })
      await expect(bar).toContainText('1 suggested removal to decide')
      const filters = page.getByRole('group', { name: 'Which questions' })
      await filters.getByRole('button', { name: /^Changed/ }).click()
      const changed = page.getByRole('listitem', { name: 'Are accounts of children private?' })
      await expect(changed).toContainText('Are accounts of children reviewed?')
      await expect(changed).toContainText('It asks for private accounts, not only a review.')
      await expect(changed.getByRole('link', { name: /Show in the guideline/ })).toBeVisible()

      await filters.getByRole('button', { name: /^New/ }).click()
      const added = page.getByRole('listitem', { name: 'Is location sharing off by default?' })
      await added.getByRole('button', { name: 'Undo' }).click()
      await expect(added).toContainText('Undone')
      await added.getByRole('button', { name: 'Use it again' }).click()
      await expect(added).not.toContainText('Undone')
      await added.getByRole('button', { name: 'Undo' }).click()
      await expect(added).toContainText('Undone')
      await filters.getByRole('button', { name: /^Remove/ }).click()
      const removal = page.getByRole('listitem', { name: 'Is there a paper form for complaints?' })
      await expect(removal).toContainText('2 links, used in 1 audit.')
      await removal.getByRole('button', { name: 'Remove' }).click()
      await expect(bar).not.toContainText('to decide')

      await page.getByRole('button', { name: '1 guideline change without a question' }).click()
      await expect(page.getByRole('list', { name: 'Guideline changes without a question' })).toContainText('Only the name of the service changed.')

      await bar.getByRole('button', { name: 'Save as v2.0' }).click()
      await page.getByRole('dialog', { name: 'Save checklist v2.0?' }).getByRole('button', { name: 'Save v2.0' }).click()
      await expect(page.getByRole('status')).toHaveText('Saved checklist v2.0.')
      await page.goto(versionsPath)
      await expect(page.getByText('Checklist made from this version')).toBeVisible()
    })

    test('creates a checklist from a saved PDF that has none', async ({ page }) => {
      const stub = await open(page, width, versionsPath, { noChecklist: true })
      await page.getByRole('button', { name: 'Create checklist' }).click()
      await page.getByRole('dialog', { name: 'Create checklist' }).getByRole('button', { name: 'Create checklist' }).click()
      await expect(page.getByText('Checklist is being created. You can leave this page.')).toBeVisible()
      expect(stub.sent.at(-1)?.body).toEqual({ kind: 'create', toVersionId: 'v2' })
      await page.getByRole('link', { name: 'Review changes' }).click({ timeout: 20_000 })
      await expect(page.getByRole('listitem', { name: 'Is location sharing off by default?' })).toContainText('New')
    })
  })
}

test('pointing at a change lights it up on the other side too, and the arrows step in reading order', async ({ page }) => {
  await open(page, 1440, comparePath)
  const view = page.getByRole('region', { name: 'Both versions, lined up' })
  const side = (name: 'before' | 'after') => view.locator(`[data-side="${name}"]`)
  await page.getByRole('button', { name: 'Next change' }).click()
  await expect(page.getByTestId('change-line')).toHaveText('New in the newer version · page 2')
  await page.getByRole('button', { name: 'Next change' }).click()
  await expect(page.getByTestId('change-line')).toHaveText('Reworded · page 3 → page 4')
  await expect(page.getByRole('button', { name: 'Next change' })).toBeDisabled()

  await page.getByRole('button', { name: 'Previous change' }).click()
  await expect(side('after').locator('[data-change="1"][data-selected]')).toHaveCount(1)
  await side('after').locator('[data-change="1"] span').first().hover()
  await expect(side('before').locator('[data-caret="1"][data-selected]')).toHaveCount(1)
})

test('pointing at one changed bit lights up only its match, and the sentence around it stays plain', async ({ page }) => {
  // One sentence with two changed bits: the second is words that only the newer version has.
  const [, reworded] = comparison.changes
  const bits = (side: 'before' | 'after') => {
    const { page: at, text, rects: [line] } = reworded[side]!
    const part = (from: number, share: number, over: object) => ({ ...line, x: line.x + line.w * from, w: line.w * share, ...over })
    return { page: at, text, rects: [part(0, 0.3, { strong: false }), part(0.3, 0.2, { part: 0 }), ...(side === 'after' ? [part(0.7, 0.2, { part: 1 })] : [])] }
  }
  const [line] = reworded.before!.rects
  const change = { ...reworded, before: bits('before'), after: bits('after'), carets: [{ side: 'before', page: line.page, x: line.x + line.w * 0.7, y: line.y, h: line.h, part: 1 }] }
  await open(page, 1440, comparePath, { comparison: { changes: [comparison.changes[0], change] } })
  await page.getByRole('button', { name: 'Next change' }).click()
  await page.getByRole('button', { name: 'Next change' }).click()
  // Row 4 holds the reworded line: a page is drawn once for each row it is in.
  const side = (name: 'before' | 'after') => page.locator(`[data-row="4"] [data-side="${name}"]`)
  const words = (name: 'before' | 'after') => side(name).locator('[data-change="2"] span')
  const lit = /ring-1/
  await expect(side('after').locator('[data-change="2"] [data-sentence]')).toHaveClass(lit)

  await words('after').nth(0).hover()
  await expect(words('before')).toHaveClass(lit)
  await expect(words('after').nth(1)).not.toHaveClass(lit)
  await expect(side('before').locator('[data-caret="2"]')).not.toHaveClass(lit)
  for (const name of ['before', 'after'] as const) await expect(side(name).locator('[data-change="2"] [data-sentence]')).not.toHaveClass(lit)

  await words('after').nth(1).hover()
  await expect(side('before').locator('[data-caret="2"]')).toHaveClass(lit)
  await expect(words('before')).not.toHaveClass(lit)
})

test('with whole pages a match that is off screen is named, and one click goes there', async ({ page }) => {
  await open(page, 1440, comparePath, { comparison: { inPlace: 0.2 } })
  const [older, newer] = ['Version 1', 'Version 2'].map((name) => page.getByRole('region', { name, exact: true }))
  await expect(newer.locator('[data-page="1"][data-status="drawn"]')).toBeVisible()
  await newer.evaluate((e) => { e.scrollTop = e.scrollHeight * 0.6 })
  await newer.locator('[data-change="2"] span').first().hover()
  await page.getByRole('button', { name: 'On page 3. Click to go there' }).click()
  await expect(older.locator('[data-change="2"][data-selected] span')).toBeInViewport()
})
