import { expect, test, type Locator, type Page } from '@playwright/test'
import { barOf, panelOf } from './evidenceDrawer'
import { AUDITOR, HEAD, answeredCount, ITEMS, PROJECT_ID, installStub, openItem, seedSession, switchSession, type Stub, type TestUser } from './stubApi'

async function openAudit(page: Page, user: TestUser): Promise<Stub> {
  const stub = await installStub(page, { withRun: false })
  await seedSession(page, user)
  await page.goto(`/projects/${PROJECT_ID}`)
  await expect(page.getByText(ITEMS[0].text)).toBeVisible()
  return stub
}

const row = (page: Page, index: number): Locator => page.locator('div.px-6.py-5').filter({ hasText: ITEMS[index].text })

test.describe('AI evidence from a code repository', () => {
  for (const width of [390, 820, 1280]) {
    test(`whole guidelines fold in the item list, ${width} wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await installStub(page, { withRun: false, twoGuidelines: true })
      // The items to pick show once the head auditor has saved a repository.
      await seedSession(page, HEAD)
      await page.goto(`/projects/${PROJECT_ID}`)
      const setUp = await panelOf(page)
      await setUp.getByRole('radio', { name: 'Code repository' }).check()
      await setUp.getByLabel('Repository address').fill('https://github.com/acme/social-app')
      await setUp.getByRole('button', { name: 'Save repository' }).click()
      await expect(setUp.getByText('Saved:')).toBeVisible()
      await switchSession(page, AUDITOR)
      await page.goto(`/projects/${PROJECT_ID}`)
      const panel = await panelOf(page)
      await panel.getByRole('radio', { name: 'Code repository' }).check()
      const second = panel.getByRole('button', { name: /Reporting Code/ })
      await expect(second).toHaveAttribute('aria-expanded', 'false')
      await expect(panel.getByRole('checkbox', { name: ITEMS[2].text })).toHaveCount(0)
      await second.click()
      await panel.getByRole('checkbox', { name: ITEMS[2].text }).check()
      await second.press('Enter')
      await expect(second).toHaveAttribute('aria-expanded', 'false')
      await expect(panel.getByText('1 picked · 1 item')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    })
  }

  test('the head auditor saves a repository; the auditor picks items, runs, opens the code and accepts one suggestion', async ({ page }) => {
    const stub = await openAudit(page, HEAD)
    let panel = await panelOf(page)

    await panel.getByRole('radio', { name: 'Code repository' }).check()
    await panel.getByLabel('Repository address').fill('https://github.com/acme/social-app')
    await panel.getByRole('button', { name: 'Save repository' }).click()
    await expect(panel.getByText('Saved:')).toBeVisible()
    expect(stub.repoBodies).toEqual([{ repoUrl: 'https://github.com/acme/social-app', branch: null }])
    await expect(panel.getByRole('button', { name: 'Check the code' })).toHaveCount(0)

    await switchSession(page, AUDITOR)
    await page.goto(`/projects/${PROJECT_ID}`)
    panel = await panelOf(page)
    await panel.getByRole('radio', { name: 'Code repository' }).check()
    await panel.getByLabel(ITEMS[0].text).check()
    await panel.getByLabel(ITEMS[1].text).check()
    await expect(panel.getByRole('group', { name: 'Run' }).getByText('2 items · repository saved')).toBeVisible()
    await panel.getByRole('button', { name: 'Check the code' }).click()
    expect(stub.repoRunItems).toEqual([['i1', 'i2']])
    await expect(panel.getByRole('heading', { name: 'Last run' })).toBeVisible({ timeout: 15_000 })
    await expect(panel.getByText('2 suggestions · 0 flagged')).toBeVisible()

    // The drawer covers the right of the page: close it to work on the checklist.
    await panel.getByRole('button', { name: 'Close AI evidence' }).click()
    await expect(panel).toBeHidden()
    await openItem(page, ITEMS[0].text)

    // Suggestions alone change nothing.
    await expect(answeredCount(page)).toHaveText('0 of 3 answered')
    await expect(row(page, 0).getByRole('region', { name: 'AI suggestion' })).toContainText('No')
    await expect(row(page, 0).getByText('Based on the code at commit abc1234, not on the live app.')).toBeVisible()
    // The commit comes with the listing: the code is read only when "Code found" is opened.
    expect(stub.codeReads).toBe(0)
    expect(stub.decisions).toHaveLength(0)

    await row(page, 0).getByRole('button', { name: 'Code found' }).click()
    await expect(row(page, 0).getByText('isPrivate: age < 18')).toBeVisible()
    await expect(row(page, 0).getByText('lines 41–43')).toBeVisible()
    await expect(row(page, 0).getByText('Quoted')).toHaveCount(1)
    const link = row(page, 0).getByRole('link', { name: 'Open on GitHub' }).first()
    await expect(link).toHaveAttribute('href', /^https:\/\/github\.com\/acme\/social-app\//)
    expect(stub.decisions).toHaveLength(0)

    // Only a decision moves the answer and the score.
    await row(page, 0).getByRole('button', { name: 'No', exact: true }).click()
    await expect(row(page, 0).getByText('Matches your answer')).toBeVisible()
    await expect(answeredCount(page)).toHaveText('1 of 3 answered')
    expect(stub.decisions).toHaveLength(1)
    expect(stub.violations).toEqual([])
  })
})
