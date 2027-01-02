import { expect, test, type Page } from '@playwright/test'
import { APP_URL } from './appSetupStub'
import { addAccount, barOf, closePanel, connect, expectAllReadable, panelOf } from './evidenceDrawer'
import { AUDITOR, HEAD, ITEMS, PROJECT_ID, answeredCount, installStub, openItem, seedSession, switchSession, type TestUser } from './stubApi'

// The head auditor sets the AI check up and the auditor runs it. The stub refuses the wrong role like the server and lists
// it as a violation, so this also shows that neither page asks for what its role may not do.

const SHOTS = process.env.E2E_SHOTS ?? ''

async function snap(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  await new Promise((done) => setTimeout(done, 500)) // let the drawer finish sliding
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

async function openAs(page: Page, user: TestUser): Promise<void> {
  await switchSession(page, user)
  await page.goto(`/projects/${PROJECT_ID}`)
  await expect(page.getByText(ITEMS[0].text)).toBeVisible()
}

for (const [device, width] of [['phone', 375], ['tablet', 768], ['computer', 1280]] as const) {
  test(`the head auditor sets up, the auditor runs and accepts, the head auditor sees the proof, at ${device} width`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 })
    const stub = await installStub(page, { withRun: false, audit: { isOff: true } })
    await seedSession(page, HEAD)
    await page.goto(`/projects/${PROJECT_ID}`)

    // 1. The head auditor sets up, and has nothing to run with.
    await expect(barOf(page)).toHaveAccessibleName('AI set-up')
    let panel = await panelOf(page)
    await panel.getByLabel('App (test accounts)').check()
    await panel.getByLabel('App address').fill(APP_URL)
    await panel.getByRole('button', { name: 'Save app address' }).click()
    await addAccount(panel, { name: 'Teen 15', group: 'Under 18', age: '15', login: 'teen15' })
    await connect(panel, 'Teen 15')
    await expect(panel.getByText('Ready. An auditor on this project can run the check.')).toBeVisible()
    await expect(panel.getByRole('button', { name: /run app check|pick items|check only|re-assess/i })).toHaveCount(0)
    await expectAllReadable(page, panel)
    await snap(page, `head-set-up-${width}`)

    // 2. The auditor sees the set-up, can't change it, and runs the check.
    await openAs(page, AUDITOR)
    panel = await panelOf(page)
    await panel.getByLabel('App (test accounts)').check()
    await expect(panel.getByText('Connected · checked 26 Dec')).toBeVisible()
    await expect(panel.getByRole('button', { name: /^(add|edit|remove|connect|reconnect|check again|save)/i })).toHaveCount(0)
    await expectAllReadable(page, panel)
    await snap(page, `auditor-run-${width}`)
    await panel.getByLabel(ITEMS[0].text).check()
    await panel.getByRole('button', { name: 'Run app check' }).click()
    expect(stub.appRunItems).toEqual([['i1']])
    await expect(panel.getByRole('heading', { name: 'Last run' })).toBeVisible({ timeout: 15_000 })
    await closePanel(panel)
    await openItem(page, ITEMS[0].text)
    await page.getByRole('button', { name: 'No', exact: true }).click()
    await expect(answeredCount(page)).toHaveText('1 of 3 answered')

    // 3. The head auditor sees the answer and where it came from, and can't decide on it or run again.
    await openAs(page, HEAD)
    await expect(page.getByText('AI suggested No · accepted')).toBeVisible()
    await expect(page.getByRole('button', { name: 'No', exact: true })).toHaveCount(0)
    panel = await panelOf(page)
    await expect(panel.getByText('Ready. An auditor on this project can run the check.')).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Last run' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: /re-assess/i })).toHaveCount(0)
    await expectAllReadable(page, panel)
    await snap(page, `head-result-${width}`)
    expect(stub.violations).toEqual([])
  })
}
