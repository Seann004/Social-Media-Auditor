import { expect, test, type Page } from '@playwright/test'
import { GUIDELINE, SEEDED_PROJECT, installCoreStub, seedCoreSession } from './coreStub'
import { HEAD } from './stubApi'

// A long "Add Guidelines" list must scroll inside the page. The page frame (sidebar and top bar) never moves.
// The backend is stubbed, so this checks the layout only.

const LIBRARY = [
  GUIDELINE,
  ...Array.from({ length: 24 }, (_, i) => ({ ...GUIDELINE, guidelineId: `g-${i}`, guidelineName: `Library guideline ${i + 1}`, itemCount: 4 })),
]

/** How far the window can scroll past the screen, and how far it has scrolled. Both must be 0. */
const frameShift = (page: Page) =>
  page.evaluate(() => {
    const doc = document.documentElement
    return { spare: doc.scrollHeight - window.innerHeight, scrolled: window.scrollY }
  })

for (const width of [390, 768, 1280]) {
  test(`ticking guidelines in a long list keeps the page in place at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await seedCoreSession(page, HEAD)
    await installCoreStub(page)
    await page.route('http://127.0.0.1:5198/api/guidelines', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: LIBRARY, headers: { 'access-control-allow-origin': '*' } })
        : route.fallback(),
    )
    await page.goto(`/projects/${SEEDED_PROJECT.id}`)
    await page.getByRole('button', { name: 'Guidelines', exact: true }).click()
    await page.getByRole('button', { name: 'Manage Guidelines' }).click()
    // The list slides open: until it has its full height, a click would only test the animation.
    const last = page.locator('label').filter({ has: page.getByText('Library guideline 24', { exact: true }) })
    const bottom = () => last.evaluate((el) => el.closest('.overflow-hidden.bg-white')!.parentElement!.style.height)
    await expect.poll(bottom).toBe('auto')

    for (const name of ['Library guideline 3', 'Library guideline 24']) {
      const row = page.locator('label').filter({ has: page.getByText(name, { exact: true }) })
      await row.click()
      await expect(row.getByRole('checkbox')).toBeChecked()
      await expect(row).toBeInViewport()
      expect(await frameShift(page)).toEqual({ spare: 0, scrolled: 0 })
    }
  })
}
