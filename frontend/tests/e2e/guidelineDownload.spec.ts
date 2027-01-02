import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import * as XLSX from 'xlsx'
import { ADMIN, CORE_ITEMS, GUIDELINE, installCoreStub, seedCoreSession } from './coreStub'
import { HEAD } from './stubApi'
import { ID, installTrackingStub } from './trackingStub'

// Browser checks for downloading a guideline (report TC-106, FR-059): the checklist as Excel and the document as PDF,
// each in the version that is chosen. The files are opened and read, not only asked for.
// On top of trackingStub.ts: a checklist with two saved versions, and a mark in each PDF that says which one it is.

const question = (itemId: string, itemDescription: string) => ({
  itemId, guidelineId: ID, itemDescription, category: 'Accounts', severity: 'major', reference: '3.1', itemName: null, helpText: null,
  answerOptions: null, verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null,
})
const savedVersion = (id: string, number: string, createdAt: string) =>
  ({ id, number, createdAt, createdBy: 'Ada Admin', basedOn: null, restoredFrom: null, itemCount: 1, changes: null })

const CURRENT = CORE_ITEMS.map((item) => question(item.key, item.text))
const FIRST = [question('a1', 'Are accounts of children reviewed?')]
const pdfOf = (version: string) => `%PDF-1.4\n% the document of ${version}\n%%EOF\n`

async function openLibrary(page: Page, user: typeof HEAD): Promise<void> {
  await installCoreStub(page)
  await installTrackingStub(page)
  const answer = (path: string, body: object | string, contentType = 'application/json') =>
    page.route(`**/api/guidelines/${path}`, (route) => route.fulfill({ contentType, body: typeof body === 'string' ? body : JSON.stringify(body) }))
  await answer('items', CURRENT)
  await answer(`${ID}/checklist-versions`, { versions: [savedVersion('c20', '2.0', '2026-03-01T09:00:00Z'), savedVersion('c10', '1.0', '2026-02-01T09:00:00Z')], draft: null, next: '2.1' })
  await answer(`${ID}/checklist-versions/c10/items`, { number: '1.0', items: FIRST })
  for (const version of ['v1', 'v2']) await answer(`${ID}/versions/${version}/file`, pdfOf(version), 'application/pdf')
  await seedCoreSession(page, user)
  await page.goto('/guidelines')
}

/** Opens the download menu, chooses the file and its version (the newest when none is given) and downloads it. */
async function download(page: Page, file: 'Checklist (Excel)' | 'Document (PDF)', version?: RegExp): Promise<Download> {
  await page.getByRole('button', { name: `Download ${GUIDELINE.guidelineName}` }).click()
  const menu = page.getByRole('dialog', { name: `Download ${GUIDELINE.guidelineName}` })
  await menu.getByLabel('File').selectOption({ label: file })
  const choice = menu.getByLabel('Version')
  await expect(choice).toBeEnabled()
  if (version) await choice.selectOption((await choice.locator('option', { hasText: version }).getAttribute('value'))!)
  const started = page.waitForEvent('download')
  await menu.getByRole('button', { name: 'Download', exact: true }).click()
  const saved = await started
  await expect(menu).toHaveCount(0)
  return saved
}

/** The questions in a downloaded checklist, with their clause references. */
async function questionsIn(file: Download): Promise<{ text: string; reference: string }[]> {
  const book = XLSX.read(await readFile(await file.path()))
  const rows = XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1, defval: '' })
  // A long title is written over two lines in its cell.
  const titles = rows.find((row) => row.includes('Item Description'))!.map((title) => title.replace(/\s+/g, ' '))
  return rows.filter((row) => row[0] === 'ITEM').map((row) => ({ text: row[titles.indexOf('Item Description')], reference: row[titles.indexOf('Clause Reference')] }))
}
const asRead = (questions: typeof FIRST) => questions.map((q) => ({ text: q.itemDescription, reference: q.reference }))

for (const [role, user] of [['admin', ADMIN], ['head auditor', HEAD]] as const) {
  test(`TC-106 (FR-059): the ${role} downloads the checklist as Excel and the document as PDF, in the version chosen`, async ({ page }) => {
    await openLibrary(page, user)

    const current = await download(page, 'Checklist (Excel)')
    expect(current.suggestedFilename()).toBe('Online Safety Code v2.0.xlsx')
    expect(await questionsIn(current)).toEqual(asRead(CURRENT))

    const first = await download(page, 'Checklist (Excel)', /v1\.0/)
    expect(first.suggestedFilename()).toBe('Online Safety Code v1.0.xlsx')
    expect(await questionsIn(first)).toEqual(asRead(FIRST))

    const newest = await download(page, 'Document (PDF)')
    expect(newest.suggestedFilename()).toBe('code.pdf')
    expect(await readFile(await newest.path(), 'utf8')).toBe(pdfOf('v2'))

    const older = await download(page, 'Document (PDF)', /Version 1/)
    expect(await readFile(await older.path(), 'utf8')).toBe(pdfOf('v1'))
  })
}
