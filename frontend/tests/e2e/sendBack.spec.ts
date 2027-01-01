import { expect, test, type Page } from '@playwright/test'
import { CORE_ITEMS, SEEDED_PROJECT, seedCoreSession, switchCoreSession } from './coreStub'
import { AUDITOR, HEAD, type TestUser } from './stubApi'
import { BLANK_PAGE, installWorkStub, itemId } from './workStub'

const row = (page: Page, index: number) => page.locator('div.px-6.py-5').filter({ hasText: CORE_ITEMS[index].text })
const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const card = (page: Page, index: number) => page.getByRole('article', { name: CORE_ITEMS[index].text })
const NOTE = 'Look at the sign-up page again'

async function openAs(page: Page, user: TestUser): Promise<void> {
  await page.goto(BLANK_PAGE)
  await switchCoreSession(page, user)
  await page.goto(`/projects/${SEEDED_PROJECT.id}`)
  await expect(page.getByRole('heading', { level: 1, name: SEEDED_PROJECT.title })).toBeVisible()
}
async function answer(page: Page, index: number, label: string): Promise<void> {
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/results'))
  await row(page, index).getByRole('button', { name: label, exact: true }).click()
  await saved
}
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
}
const shot = async (page: Page, name: string) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true }) }

for (const width of [390, 768, 1280]) {
  test(`the head auditor reads live answers and sends a question back at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await seedCoreSession(page, AUDITOR)
    const stub = await installWorkStub(page)

    // The auditor answers two questions and hasn't submitted.
    await page.goto(`/projects/${SEEDED_PROJECT.id}`)
    await expect(page.getByText('Your head auditor can see your answers as you save them.')).toBeVisible()
    await answer(page, 0, 'Yes')
    await answer(page, 1, 'Yes')

    // 1. The head auditor sees those answers already, greyed as in progress.
    await openAs(page, HEAD)
    await expect(page.getByText('Your head auditor can see your answers as you save them.')).toHaveCount(0)
    await tab(page, 'Results').click()
    await page.getByRole('button', { name: AUDITOR.userName }).click()
    await expect(page.getByText(`In progress: ${AUDITOR.userName} hasn't submitted yet. These answers can still change.`)).toBeVisible()
    await expect(card(page, 0).getByText('In progress')).toBeVisible()
    await expectNoSidewaysScroll(page)
    await shot(page, `live-${width}`)

    // 2. They send one question back with a note.
    await card(page, 0).getByRole('button', { name: 'Send back to the auditor' }).click()
    await page.getByRole('textbox', { name: 'Note for the auditor' }).fill(NOTE)
    await page.getByRole('button', { name: 'Add to send-back' }).click()
    await expect(card(page, 0)).toContainText(`Will be sent back: ${NOTE}`)
    const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/send-back'))
    await page.getByRole('button', { name: 'Send back 1 question' }).click()
    await sent
    expect(stub.sendBacks()).toEqual([expect.objectContaining({ itemId: itemId('a1'), userId: AUDITOR.userId, note: NOTE, answeredAt: null })])
    await expectNoSidewaysScroll(page)

    // 3. The auditor sees the banner and the note, changes the answer and submits.
    await openAs(page, AUDITOR)
    await expect(page.getByText('The head auditor sent back 1 question')).toBeVisible()
    await expect(page.getByText('Submission Rejected')).toHaveCount(0)
    await expect(row(page, 0).getByText(NOTE)).toBeVisible()
    await expectNoSidewaysScroll(page)
    await shot(page, `auditor-${width}`)
    await answer(page, 0, 'No')
    for (const index of [2, 3]) await answer(page, index, 'Yes')
    await page.getByRole('button', { name: /Submit for Review/ }).click()
    const submitted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/submit'))
    await page.getByRole('dialog').getByRole('button', { name: 'Submit', exact: true }).click()
    await submitted
    await expect(page.getByText('The head auditor sent back 1 question')).toHaveCount(0)

    // 4. The head auditor sees the answer settled, no longer in progress, and answered again.
    await openAs(page, HEAD)
    await tab(page, 'Results').click()
    await expect(page.getByText(/Answered again on 2 Jan 2027/)).toBeVisible()
    await page.getByRole('button', { name: AUDITOR.userName }).click()
    await expect(page.getByText(/In progress:/)).toHaveCount(0)
    await expect(card(page, 0).getByText('In progress')).toHaveCount(0)
    await expectNoSidewaysScroll(page)
    await shot(page, `answered-${width}`)
    expect(stub.violations).toEqual([])
  })
}
