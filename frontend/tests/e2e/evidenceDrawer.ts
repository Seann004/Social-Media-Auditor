// The AI drawer as a person uses it: opening it, adding and connecting test accounts, and checking that all of it can be read.
import { expect, type Locator, type Page } from '@playwright/test'

/** An auditor's drawer, or a head auditor's. */
const PANEL = /^AI (evidence assessment|set-up)$/
export const PASSWORD = 'Sup3r-secret-pw-9431'

export const barOf = (page: Page): Locator => page.getByRole('region', { name: PANEL })

/** The panel lives in a drawer opened from the slim bar at the top of the audit page. */
export async function panelOf(page: Page): Promise<Locator> {
  await barOf(page).getByRole('button', { name: /^Open AI/ }).click()
  const panel = page.getByRole('dialog', { name: PANEL })
  await expect(panel).toBeVisible()
  return panel
}

/** Closes the drawer so it no longer covers the checklist rows. */
export async function closePanel(panel: Locator): Promise<void> {
  await panel.getByRole('button', { name: /^Close AI/ }).click()
  await expect(panel).toBeHidden()
}

export async function addAccount(panel: Locator, fields: { name: string; group: string; age: string; login: string }): Promise<void> {
  await panel.getByRole('button', { name: 'Add test account' }).click()
  await panel.getByLabel('Account name').fill(fields.name)
  await panel.getByLabel('Age group').selectOption({ label: fields.group })
  await panel.getByLabel('Age (optional)').fill(fields.age)
  await panel.getByLabel('Login name').fill(fields.login)
  await panel.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await panel.getByRole('button', { name: 'Save account' }).click()
  await expect(panel.getByText(fields.name, { exact: true })).toBeVisible()
}

/** Signs one account in through its window: a click in the picture is all the made-up app needs. */
export async function connect(panel: Locator, label: string): Promise<void> {
  await panel.getByRole('button', { name: `Connect ${label}` }).click()
  const window = panel.getByRole('region', { name: `Sign in to the app as ${label}` })
  await window.getByRole('img', { name: 'Live view of the app page' }).click()
  await expect(window.getByText('Sending…')).toBeHidden()
  await window.getByRole('button', { name: 'Done' }).click()
  await expect(window).toBeHidden()
}

/** The texts that can't be read in full: cut short by their own box, or outside the drawer. */
export const cutOff = (panel: Locator): Promise<string[]> =>
  panel.evaluate((drawer) => {
    const frame = drawer.getBoundingClientRect()
    return [...drawer.querySelectorAll<HTMLElement>('*')]
      .filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
      .filter((el) => !el.closest('.sr-only') && getComputedStyle(el).visibility === 'visible')
      .filter((el) => {
        const box = el.getBoundingClientRect()
        const isClipped = getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth
        return isClipped || box.left < frame.left || box.right > frame.right
      })
      .map((el) => el.textContent ?? '')
  })

/** Whether an element can be seen from top to bottom where the page stands now: not scrolled away, not under the footer. */
export const isUncovered = (target: Locator): Promise<boolean> =>
  target.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return [box.top + 2, box.bottom - 2].every((y) => el.contains(document.elementFromPoint(box.left + box.width / 2, y)))
  })

/** Nothing of the drawer is cut off, and neither the page nor the drawer scrolls sideways. */
export async function expectAllReadable(page: Page, panel: Locator): Promise<void> {
  expect(await cutOff(panel)).toEqual([])
  const sideways = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('[role=dialog] .overflow-y-auto')].filter((el) => el.scrollWidth > el.clientWidth).length,
  )
  expect(sideways).toBe(0)
}
