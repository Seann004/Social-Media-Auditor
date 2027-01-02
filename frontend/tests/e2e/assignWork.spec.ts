import { expect, test, type Page } from '@playwright/test'
import { CORE_ITEMS, GUIDELINE, SECOND_AUDITOR, SEEDED_PROJECT, seedCoreSession, switchCoreSession } from './coreStub'
import { AUDITOR, HEAD, openItem, type TestUser } from './stubApi'
import { BLANK_PAGE, installWorkStub, itemId } from './workStub'

const CATEGORY = GUIDELINE.categories[0]
const row = (page: Page, index: number) => page.locator('div.px-6.py-5').filter({ hasText: CORE_ITEMS[index].text })
const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function openAs(page: Page, user: TestUser): Promise<void> {
  // From an empty page: the open one could still write its own session over the new one.
  await page.goto(BLANK_PAGE)
  await switchCoreSession(page, user)
  await page.goto(`/projects/${SEEDED_PROJECT.id}`)
  await expect(page.getByRole('heading', { level: 1, name: SEEDED_PROJECT.title })).toBeVisible()
}
async function answer(page: Page, index: number, label: string): Promise<void> {
  await openItem(page, CORE_ITEMS[index].text)
  const button = row(page, index).getByRole('button', { name: label, exact: true })
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/results'))
  await button.click()
  await saved
}
async function submitPart(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Submit my part' }).click()
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/submit'))
  await page.getByRole('dialog').getByRole('button', { name: 'Submit', exact: true }).click()
  await sent
}
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
}

for (const width of [390, 768, 1280]) {
  test(`work is divided, done, sent back, approved and read per auditor at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await seedCoreSession(page, HEAD)
    const stub = await installWorkStub(page)
    await page.goto(`/projects/${SEEDED_PROJECT.id}`)

    // The first auditor does items 1 and 2, the second does 2, 3 and 4.
    await tab(page, 'Assign work').click()
    await expect(page.getByText('Right now everyone does everything.')).toBeVisible()
    await page.getByRole('button', { name: `Show the items of ${CATEGORY}` }).click()
    const tick = (user: TestUser, index: number) => page.getByRole('checkbox', { name: `${user.userName} does ${CORE_ITEMS[index].text}` })
    await tick(AUDITOR, 2).uncheck()
    await tick(AUDITOR, 3).uncheck()
    await tick(SECOND_AUDITOR, 0).uncheck()
    await expectNoSidewaysScroll(page)
    await expect(tab(page, 'Save')).toBeInViewport()
    await tab(page, 'Save').click()
    await expect(page.getByRole('button', { name: /^(Save|Saving…)$/ })).toHaveCount(0)
    expect(stub.work().assignments).toHaveLength(5)

    // Each auditor sees and submits only their own part.
    await openAs(page, AUDITOR)
    await expect(page.getByText(CORE_ITEMS[0].text)).toBeVisible()
    await expect(page.getByText(CORE_ITEMS[2].text)).toHaveCount(0)
    await expect(tab(page, 'Assign work')).toHaveCount(0)
    await answer(page, 0, 'Yes')
    await answer(page, 1, 'No')
    await submitPart(page)
    await expect(page.getByText('You submitted your part')).toBeVisible()
    await expect(page.getByText(`Waiting for ${SECOND_AUDITOR.userName}`)).toBeVisible()
    await openItem(page, CORE_ITEMS[0].text)
    await expect(row(page, 0).getByRole('button', { name: 'Yes', exact: true })).toBeDisabled()

    // The head auditor reads only what was submitted, and only in Results.
    await openAs(page, HEAD)
    await expect(tab(page, 'Results')).toBeVisible()
    await expect(row(page, 0)).toBeVisible()
    await expect(page.getByText(new RegExp(`${AUDITOR.userName}: `))).toHaveCount(0)
    await expect(page.getByText('Compliance', { exact: true })).toHaveCount(0)
    await tab(page, 'Results').click()
    await page.getByRole('button', { name: AUDITOR.userName }).click()
    await expect(page.getByRole('article')).toHaveCount(2)
    await page.getByRole('button', { name: 'All auditors' }).click()
    await page.getByRole('button', { name: SECOND_AUDITOR.userName }).click()
    await expect(page.getByText(`In progress: ${SECOND_AUDITOR.userName} hasn't submitted yet. These answers can still change.`)).toBeVisible()
    await expectNoSidewaysScroll(page)

    await openAs(page, SECOND_AUDITOR)
    await expect(row(page, 0)).toHaveCount(0)
    await expect(page.getByText(CORE_ITEMS[0].text)).toHaveCount(0)
    for (const [index, label] of [[1, 'Yes'], [2, 'Yes'], [3, 'Partially']] as const) await answer(page, index, label)
    await submitPart(page)

    // They answered item 2 differently. The head auditor settles it in Results.
    await openAs(page, HEAD)
    await page.getByRole('button', { name: 'Review Submission' }).click()
    const settling = page.getByRole('region', { name: 'Needs your final answer (1)' })
    await expect(settling).toContainText(CORE_ITEMS[1].text)
    await expect(settling).toContainText(`${AUDITOR.userName}: Non-Compliant`)
    await expectNoSidewaysScroll(page)
    await settling.getByLabel('Resolution note').fill('Checked it myself')
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/settle-${width}.png`, fullPage: true })
    await settling.getByRole('button', { name: 'No', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Your final answers (1)' })).toContainText('Checked it myself')

    // One part goes back. The other stays submitted.
    await page.getByRole('checkbox', { name: AUDITOR.userName }).uncheck()
    await tab(page, 'Reject').click()
    await expect(page.getByRole('button', { name: 'Review Submission' })).toHaveCount(0)
    expect(stub.work().submittedBy).toEqual([AUDITOR.userId])

    await openAs(page, SECOND_AUDITOR)
    await answer(page, 3, 'Yes')
    await submitPart(page)
    await openAs(page, HEAD)
    await page.getByRole('button', { name: 'Review Submission' }).click()
    await tab(page, 'Approve').click()
    await expect(page.getByText('Submission Approved')).toBeVisible()

    // The results of each auditor.
    await tab(page, 'Results').click()
    await expect(page.getByRole('row', { name: new RegExp(`${AUDITOR.userName}.*2/2.*50%.*Submitted`) })).toBeVisible()
    await expect(page.getByRole('row', { name: new RegExp(`${SECOND_AUDITOR.userName}.*3/3.*100%.*Submitted`) })).toBeVisible()
    await expectNoSidewaysScroll(page)
    await page.getByRole('button', { name: SECOND_AUDITOR.userName }).click()
    await expect(page.getByRole('article')).toHaveCount(3)
    await expect(page.getByRole('article').filter({ hasText: CORE_ITEMS[1].text })).toContainText(`${AUDITOR.userName}: Non-Compliant`)
    await expectNoSidewaysScroll(page)

    // After approval an auditor sees everyone's answers.
    await openAs(page, AUDITOR)
    await openItem(page, CORE_ITEMS[1].text)
    await expect(row(page, 1).getByText(`${SECOND_AUDITOR.userName}: Yes`)).toBeVisible()
    expect(stub.answers(SEEDED_PROJECT.id).some((a) => a.itemId === itemId('a3') && a.userId === AUDITOR.userId)).toBe(false)
    expect(stub.violations).toEqual([])
  })
}

for (const width of [390, 768, 1280]) {
  test(`an item is turned off and on in the Checklist tab, and Assign work follows, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await seedCoreSession(page, HEAD)
    const stub = await installWorkStub(page)
    await page.goto(`/projects/${SEEDED_PROJECT.id}`)

    await row(page, 1).getByRole('button', { name: 'Turn off this item' }).click()
    const off = page.getByRole('region', { name: 'Not audited' })
    await expect(off.getByText(CORE_ITEMS[1].text)).toBeVisible()
    await expect(row(page, 1)).toHaveCount(0)
    expect(stub.work()).toMatchObject({ divided: false, off: [itemId('a2')] })
    await expectNoSidewaysScroll(page)

    await tab(page, 'Assign work').click()
    await page.getByRole('button', { name: `Show the items of ${CATEGORY}` }).click()
    await expect(page.getByText(CORE_ITEMS[0].text)).toBeVisible()
    await expect(page.getByText(CORE_ITEMS[1].text)).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: /^Audit / })).toHaveCount(0)
    await expectNoSidewaysScroll(page)

    await tab(page, 'Checklist').click()
    await off.getByRole('button', { name: `Turn on ${CORE_ITEMS[1].text}` }).click()
    await expect(row(page, 1)).toBeVisible()
    await expect(off).toHaveCount(0)
    // On a phone the sections are in a dropdown, without their ticks.
    await expect(page.getByRole('button', { name: 'Turn off section' })).toBeVisible({ visible: width < 768 })
    expect(stub.violations).toEqual([])
  })
}
