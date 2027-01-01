import { expect, test, type Page } from '@playwright/test'
import { CORE_ITEMS, SEEDED_PROJECT, seedCoreSession, switchCoreSession } from './coreStub'
import { AUDITOR, HEAD, openItem, type TestUser } from './stubApi'
import { BLANK_PAGE, installWorkStub, itemId } from './workStub'

const row = (page: Page, index: number) => page.locator('div.px-6.py-5').filter({ hasText: CORE_ITEMS[index].text })
const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const card = (page: Page, index: number) => page.getByRole('article', { name: CORE_ITEMS[index].text })
const NOTE = 'Look at the sign-up page again'
const NOTE2 = 'Also check the age screen'

async function openAs(page: Page, user: TestUser): Promise<void> {
  await page.goto(BLANK_PAGE)
  await switchCoreSession(page, user)
  await page.goto(`/projects/${SEEDED_PROJECT.id}`)
  await expect(page.getByRole('heading', { level: 1, name: SEEDED_PROJECT.title })).toBeVisible()
}
async function answer(page: Page, index: number, label: string): Promise<void> {
  await openItem(page, CORE_ITEMS[index].text)
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/results'))
  await row(page, index).getByRole('button', { name: label, exact: true }).click()
  await saved
}
async function sendOne(page: Page, note: string): Promise<void> {
  await card(page, 0).getByRole('button', { name: 'Send back to the auditor' }).click()
  await page.getByRole('textbox', { name: 'Note for the auditor' }).fill(note)
  await page.getByRole('button', { name: 'Add to send-back' }).click()
  await expect(card(page, 0)).toContainText(`Will be sent back: ${note}`)
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/send-back'))
  await page.getByRole('button', { name: 'Send back 1 question' }).click()
  await sent
}
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
}
const shot = async (page: Page, name: string) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true }) }

for (const width of [390, 768, 1280]) {
  test(`the head auditor reads live answers and sends a question back twice, and both sides see it in the Sent back tab at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await seedCoreSession(page, AUDITOR)
    const stub = await installWorkStub(page)

    // The auditor answers two questions and hasn't submitted.
    await page.goto(`/projects/${SEEDED_PROJECT.id}`)
    await answer(page, 0, 'Yes')
    await answer(page, 1, 'Yes')

    // 1. The head auditor sees those answers already, greyed as in progress.
    await openAs(page, HEAD)
    await tab(page, 'Results').click()
    await page.getByRole('button', { name: AUDITOR.userName }).click()
    await expect(page.getByText(`In progress: ${AUDITOR.userName} hasn't submitted yet. These answers can still change.`)).toBeVisible()
    await expect(card(page, 0).getByText('In progress')).toBeVisible()
    await expectNoSidewaysScroll(page)
    await shot(page, `live-${width}`)

    // 2. They send the same question back twice; both notes are kept.
    await sendOne(page, NOTE)
    await sendOne(page, NOTE2)
    expect(stub.sendBacks().map((r) => [r.itemId, r.note, r.answeredAt])).toEqual([[itemId('a1'), NOTE, null], [itemId('a1'), NOTE2, null]])
    await tab(page, 'Sent back (1)').click()
    await expect(page.getByRole('article')).toHaveCount(1)
    await expect(page.getByRole('article').getByText(`To ${AUDITOR.userName}, 2 Jan 2027:`)).toHaveCount(2)
    await expectNoSidewaysScroll(page)
    await shot(page, `head-tab-${width}`)

    // 3. The auditor has no banner; they open the Sent back tab, read both notes with the answer then, go to the question, change it and submit.
    await openAs(page, AUDITOR)
    await expect(page.getByText(/The head auditor sent back/)).toHaveCount(0)
    await expect(page.getByText('Submission Rejected')).toHaveCount(0)
    await expect(page.getByRole('button', { name: CORE_ITEMS[0].text })).toContainText('Sent back')
    await tab(page, 'Sent back (1)').click()
    const sentCard = page.getByRole('article')
    await expect(sentCard).toHaveCount(1)
    await expect(sentCard.getByRole('listitem').first()).toContainText(NOTE2)
    await expect(sentCard.getByRole('listitem').nth(1)).toContainText(NOTE)
    await expect(sentCard.getByText('Your answer then: Yes')).toHaveCount(2)
    await expect(sentCard.getByText('Your answer now: Yes')).toBeVisible()
    await expect(sentCard.getByText(/^Changed/)).toHaveCount(0)
    await expectNoSidewaysScroll(page)
    await shot(page, `auditor-tab-${width}`)
    await sentCard.getByRole('button', { name: 'Go to the question' }).click()
    await expect(row(page, 0).getByText(NOTE)).toBeVisible()
    await expect(row(page, 0).getByText(NOTE2)).toBeVisible()
    await expect(page.getByRole('button', { name: /\d+ Flagged/ })).toHaveCount(0)
    await expectNoSidewaysScroll(page)
    await shot(page, `auditor-${width}`)
    await answer(page, 0, 'No')
    await tab(page, 'Sent back (1)').click()
    await expect(page.getByRole('article').getByText('Your answer now: No')).toBeVisible()
    await expect(page.getByRole('article').getByText('Changed since it was sent back. Submit to send it.')).toBeVisible()
    await shot(page, `changed-${width}`)
    await tab(page, 'Checklist').click()
    for (const index of [2, 3]) await answer(page, index, 'Yes')
    await page.getByRole('button', { name: /Submit for Review/ }).click()
    const submitted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/submit'))
    await page.getByRole('dialog').getByRole('button', { name: 'Submit', exact: true }).click()
    await submitted
    await expect(tab(page, 'Sent back (1)')).toHaveCount(0)

    // 4. The head auditor's Sent back tab shows the question answered again, and Results no longer greys it.
    await openAs(page, HEAD)
    await tab(page, 'Sent back').click()
    await expect(page.getByText('Answered again on 2 Jan 2027')).toHaveCount(2)
    await expectNoSidewaysScroll(page)
    await shot(page, `answered-${width}`)
    await tab(page, 'Results').click()
    await page.getByRole('button', { name: AUDITOR.userName }).click()
    await expect(page.getByText(/In progress:/)).toHaveCount(0)
    await expect(card(page, 0).getByText('In progress')).toHaveCount(0)
    expect(stub.violations).toEqual([])
  })
}
