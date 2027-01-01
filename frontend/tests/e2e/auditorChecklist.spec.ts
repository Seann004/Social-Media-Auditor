// The auditor's checklist page from start to end: one item open at a time, answered with the AI, and on to the next.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { AUDITOR, ITEMS, PROJECT_ID, answeredCount, installStub, openItem, seedSession } from './stubApi'

const line = (page: Page, index: number): Locator => page.locator('h3 > button').filter({ hasText: ITEMS[index].text })
const openRow = (page: Page): Locator => page.locator('div.px-6.py-5')
const button = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true })

async function expectNothingCutOff(page: Page): Promise<void> {
  const width = page.viewportSize()!.width
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const parts = [button(page, 'Open AI evidence'), page.getByRole('button', { name: 'Submit for Review' }), answeredCount(page), openRow(page), button(page, 'Next')]
  for (const part of parts) {
    const box = (await part.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
  }
}
const snap = async (page: Page, name: string): Promise<void> => {
  if (!process.env.E2E_SHOTS) return
  await page.waitForTimeout(600) // let the list finish appearing
  await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true })
}

for (const width of [375, 768, 1280]) {
  test(`an auditor answers with the AI, goes on to the next section, filters and submits, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const stub = await installStub(page, { withRun: true, twoGuidelines: true })
    await seedSession(page, AUDITOR)
    await page.goto(`/projects/${PROJECT_ID}`)

    // The first item without an answer is open, and only that one.
    await expect(line(page, 0)).toHaveAttribute('aria-expanded', 'true')
    await expect(line(page, 1)).toHaveAttribute('aria-expanded', 'false')
    await expect(answeredCount(page)).toHaveText('0 of 3 answered')
    await expectNothingCutOff(page)
    await page.waitForTimeout(600) // a scroll would have happened by now
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport()
    await snap(page, `checklist-open-${width}`)

    // The AI's answer fills in the findings and the photo, and its box folds.
    await openRow(page).getByRole('button', { name: 'No', exact: true }).click()
    await expect(openRow(page).getByText('Matches your answer')).toBeVisible()
    await expect(openRow(page).getByLabel('Findings')).toHaveValue(/The sign-up page has no link/)
    await expect(answeredCount(page)).toHaveText('1 of 3 answered')
    await snap(page, `checklist-agreed-${width}`)

    // Next: the following item, then the one in the other guideline.
    await button(page, 'Next').click()
    await expect(line(page, 1)).toHaveAttribute('aria-expanded', 'true')
    await expect(line(page, 0)).toHaveAttribute('aria-expanded', 'false')
    await expect(line(page, 0)).toContainText('No')
    await openRow(page).getByRole('button', { name: 'No', exact: true }).click()
    await expect(answeredCount(page)).toHaveText('2 of 3 answered')
    await button(page, 'Next').click()
    await expect(line(page, 2)).toHaveAttribute('aria-expanded', 'true')
    await expect(line(page, 0)).toHaveCount(0)

    // Flagged is not an answer: it shows in the filter, and Submit takes the auditor back to it.
    await openRow(page).getByRole('button', { name: 'Flag', exact: true }).click()
    await expect(line(page, 2)).toContainText('Flagged')
    await expect(openRow(page).getByText('This is the last item without an answer.')).toBeVisible()
    await button(page, 'Not answered 1').click()
    await expect(page.locator('h3 > button')).toHaveCount(1)
    await snap(page, `checklist-filter-${width}`)
    await button(page, 'All').click()
    await openItem(page, ITEMS[2].text)
    await page.getByRole('button', { name: 'Submit for Review' }).click()
    await expect(page.getByText('1 item still needs an answer. It is open below.')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await snap(page, `checklist-missing-${width}`)

    await openRow(page).getByRole('button', { name: 'Yes', exact: true }).click()
    await expect(answeredCount(page)).toHaveText('3 of 3 answered')
    await expect(openRow(page).getByText('Every item is answered.')).toBeVisible()
    await page.getByRole('button', { name: 'Submit for Review' }).click()
    await expect(page.getByRole('dialog', { name: 'Submit for review?' })).toBeVisible()
    await snap(page, `checklist-submit-${width}`)
    expect(stub.violations).toEqual([])
  })
}
