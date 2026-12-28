import { expect, test, type Locator, type Page } from '@playwright/test'
import { auditRun } from './auditStub'
import { APP_URL, CANNOT_TELL, type StubAccount } from './appSetupStub'
import { AUDITOR, answeredCount, ITEMS, PROJECT_ID, installStub, quote, seedSession, type SortedChecklist, type Stub, type StubOptions } from './stubApi'

const SHOTS = process.env.E2E_SHOTS ?? ''
const PASSWORD = 'Sup3r-secret-pw-9431'

async function openAudit(page: Page, options: Omit<StubOptions, 'withRun'> = {}): Promise<Stub> {
  const stub = await installStub(page, { withRun: false, ...options })
  await seedSession(page, AUDITOR)
  await page.goto(`/projects/${PROJECT_ID}`)
  await expect(page.getByText(ITEMS[0].text)).toBeVisible()
  return stub
}

const row = (page: Page, index: number): Locator => page.locator('div.px-6.py-5').filter({ hasText: ITEMS[index].text })
const barOf = (page: Page): Locator => page.getByRole('region', { name: 'AI evidence assessment' })

/** The panel lives in a drawer opened from the slim bar at the top of the audit page. */
async function panelOf(page: Page): Promise<Locator> {
  await barOf(page).getByRole('button', { name: 'Open AI evidence' }).click()
  const panel = page.getByRole('dialog', { name: 'AI evidence assessment' })
  await expect(panel).toBeVisible()
  return panel
}

/** Closes the drawer so it no longer covers the checklist rows. */
async function closePanel(panel: Locator): Promise<void> {
  await panel.getByRole('button', { name: 'Close AI evidence' }).click()
  await expect(panel).toBeHidden()
}

async function snap(target: Page | Locator, name: string): Promise<void> {
  if (!SHOTS) return
  await new Promise((done) => setTimeout(done, 500)) // let the entrance animation finish
  await target.screenshot({ path: `${SHOTS}/${name}.png` })
}

async function addAccount(panel: Locator, fields: { name: string; group: string; age: string; login: string }): Promise<void> {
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
async function connect(panel: Locator, label: string): Promise<void> {
  await panel.getByRole('button', { name: `Connect ${label}` }).click()
  const window = panel.getByRole('region', { name: `Sign in to the app as ${label}` })
  await window.getByRole('img', { name: 'Live view of the app page' }).click()
  await expect(window.getByText('Sending…')).toBeHidden()
  await window.getByRole('button', { name: 'Done' }).click()
  await expect(window).toBeHidden()
}

/** The texts that can't be read in full: cut short by their own box, or outside the drawer. */
const cutOff = (panel: Locator): Promise<string[]> =>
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
const isUncovered = (target: Locator): Promise<boolean> =>
  target.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return [box.top + 2, box.bottom - 2].every((y) => el.contains(document.elementFromPoint(box.left + box.width / 2, y)))
  })

/** Nothing of the drawer is cut off, and neither the page nor the drawer scrolls sideways. */
async function expectAllReadable(page: Page, panel: Locator): Promise<void> {
  expect(await cutOff(panel)).toEqual([])
  const sideways = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('[role=dialog] .overflow-y-auto')].filter((el) => el.scrollWidth > el.clientWidth).length,
  )
  expect(sideways).toBe(0)
}

async function setUpApp(page: Page): Promise<Locator> {
  const panel = await panelOf(page)
  await panel.getByLabel('App (test accounts)').check()
  await expect(barOf(page).getByText('Needs setup')).toBeVisible()
  await panel.getByLabel('App address').fill(APP_URL)
  await panel.getByRole('button', { name: 'Save app address' }).click()
  await addAccount(panel, { name: 'Teen 15', group: 'Under 18', age: '15', login: 'teen15' })
  await addAccount(panel, { name: 'Adult 30', group: 'Adult', age: '30', login: 'adult30' })
  return panel
}

test.describe('AI evidence from inside the app', () => {
  test('auditor adds the app, connects two accounts, picks items, runs, replays a step and accepts one suggestion', async ({ page }) => {
    const stub = await openAudit(page)
    const panel = await setUpApp(page)
    expect(stub.accountBodies.map((a) => a.label)).toEqual(['Teen 15', 'Adult 30'])
    await expect(panel.getByText('Not connected', { exact: true })).toHaveCount(2)

    // Saved accounts are not enough: one has to be signed in once.
    await expect(barOf(page).getByText('Needs setup')).toBeVisible()
    await connect(panel, 'Teen 15')
    await expect(barOf(page).getByText('Ready')).toBeVisible()
    await connect(panel, 'Adult 30')
    await expect(panel.getByText('Connected · checked 26 Dec')).toHaveCount(2)

    await panel.getByRole('button', { name: 'Check only some items' }).click()
    await panel.getByLabel(ITEMS[0].text).check()
    await panel.getByLabel(ITEMS[1].text).check()
    await expect(panel.getByText('2 of 5 picked')).toBeVisible()
    await expect(panel.getByRole('group', { name: 'Run' }).getByText('2 items · 2 accounts connected')).toBeVisible()
    await snap(panel, 'app-panel')

    await panel.getByRole('button', { name: 'Run app check' }).click()
    expect(stub.appRunItems).toEqual([['i1', 'i2']])
    await expect(panel.getByText(`Checking in the app: ${ITEMS[0].text} · step 3 of 15`)).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Last run' })).toBeVisible({ timeout: 15_000 })
    await expect(panel.getByText('2 suggestions · 0 flagged')).toBeVisible()
    await expect(panel.getByText('Left changed')).toBeVisible()
    await closePanel(panel)
    await expect(barOf(page).getByText('Last run: 2 suggestions · 0 flagged')).toBeVisible()

    // Suggestions alone change nothing.
    await expect(answeredCount(page)).toHaveText('0/3')
    await expect(row(page, 0).getByRole('region', { name: 'AI suggestion' })).toContainText('No')
    expect(stub.decisions).toHaveLength(0)

    // Replay: every step with its picture, the refused one with its reason.
    await row(page, 0).getByRole('button', { name: 'Replay steps' }).click()
    const replay = page.getByRole('dialog', { name: "Replay of the AI's steps" })
    const steps = replay.getByRole('list', { name: 'Steps' }).getByRole('listitem')
    await expect(steps).toHaveCount(3)
    const picture = replay.getByRole('img', { name: 'Screenshot of step 1' })
    await expect(picture).toBeVisible()
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    await snap(page, 'replay')

    await replay.getByRole('button', { name: 'Next' }).click()
    await expect(replay.getByText('Deleting an account is never allowed.')).toBeVisible()
    await expect(steps.nth(1)).toContainText('Refused')
    await expect(replay.getByText('No screenshot for this step')).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(replay.getByRole('img', { name: 'Screenshot of step 3' })).toBeVisible()
    await expect(replay.getByRole('heading', { name: 'Left changed' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(replay).toBeHidden()
    expect(stub.decisions).toHaveLength(0)

    // Only a decision moves the answer and the score.
    await row(page, 0).getByRole('button', { name: 'Accept', exact: true }).click()
    await expect(row(page, 0).getByText('Accepted', { exact: true })).toBeVisible()
    await expect(answeredCount(page)).toHaveText('1/3')
    expect(stub.decisions).toHaveLength(1)
    expect(stub.violations).toEqual([])
  })

  test('the password never appears on the page after saving an account', async ({ page }) => {
    const stub = await openAudit(page)
    const panel = await setUpApp(page)

    expect(stub.accountBodies[0].password).toBe(PASSWORD) // it was sent once, to the server
    await expect(panel.getByText('Not connected', { exact: true })).toHaveCount(2)
    expect(await page.content()).not.toContain(PASSWORD)
    const kept = await page.evaluate(
      (secret) => ({
        inputs: [...document.querySelectorAll('input, textarea')].some((el) => (el as HTMLInputElement).value.includes(secret)),
        storage: JSON.stringify({ ...localStorage, ...sessionStorage }).includes(secret),
      }),
      PASSWORD,
    )
    expect(kept).toEqual({ inputs: false, storage: false })
    expect(stub.violations).toEqual([])
  })

  test('the page stays usable when the app endpoints answer 503', async ({ page }) => {
    const stub = await openAudit(page, { appDown: true })
    const panel = await panelOf(page)

    await panel.getByLabel('App (test accounts)').check()
    await expect(panel.getByRole('alert').filter({ hasText: 'Checking inside the app is not set up on this server.' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Run app check' })).toHaveCount(0)

    // The page-based check and the ordinary audit are untouched.
    await panel.getByLabel('Public pages').check()
    await expect(panel.getByRole('button', { name: 'Run assessment' })).toBeVisible()
    await closePanel(panel)
    await row(page, 0).getByRole('button', { name: 'Yes' }).click()
    await expect(answeredCount(page)).toHaveText('1/3')
    expect(stub.savedAnswers).toHaveLength(1)
    expect(stub.violations).toEqual([])
  })
})

/** One account in each of the three states; the app never lets Done tell for the second. */
const THREE_STATES: StubAccount[] = [
  { id: 'a1', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.fifteen@example.test', connection: 'connected' },
  {
    id: 'a2',
    label: 'Adult 30',
    ageGroup: 'adult',
    age: 30,
    loginName: 'adult.thirty@example.test',
    connection: 'needs_reconnect',
    connectionNote: 'The app asks this account to log in.',
    cannotTell: true,
  },
  { id: 'a3', label: 'Teen 13', ageGroup: 'under_18', age: 13, loginName: 'teen.thirteen@example.test', connection: 'not_connected' },
]

test.describe('The sign-in window on a low screen', () => {
  test.use({ viewport: { width: 1280, height: 700 } })

  test('comes into view by itself, and a press on a picture that is partly scrolled away arrives where it was made', async ({ page }) => {
    const stub = await openAudit(page, { appSetup: { accounts: THREE_STATES } })
    const panel = await panelOf(page)
    await panel.getByLabel('App (test accounts)').check()
    await panel.getByRole('button', { name: 'Edit set-up' }).click()
    await panel.getByRole('button', { name: 'Connect Teen 13' }).click()
    const window = panel.getByRole('region', { name: 'Sign in to the app as Teen 13' })
    const picture = window.getByRole('img', { name: 'Live view of the app page' })
    await expect(picture).toBeVisible()
    await expect.poll(() => isUncovered(picture)).toBe(true)
    await snap(page, 'sign-in-window-opened')

    // Only the top of the picture stays in view.
    await picture.evaluate((img) => {
      const area = img.closest('.overflow-y-auto')!
      area.scrollTop -= area.getBoundingClientRect().bottom - 220 - img.getBoundingClientRect().top
    })
    const box = (await picture.boundingBox())!
    await page.mouse.click(box.x + 100, box.y + 30)
    await expect.poll(() => stub.signInClicks.length).toBe(1)
    const scale = 1280 / box.width
    expect(Math.abs(stub.signInClicks[0].x - 100 * scale)).toBeLessThan(2)
    expect(Math.abs(stub.signInClicks[0].y - 30 * scale)).toBeLessThan(2)
    expect((await picture.boundingBox())!.y).toBeCloseTo(box.y, 0)
    expect(stub.violations).toEqual([])
  })
})

for (const [device, width] of [['phone', 375], ['tablet', 768]] as const) {
  test.describe(`An audit of the whole checklist at ${device} width`, () => {
    test.use({ viewport: { width, height: 812 } })
    const appSetup = { accounts: THREE_STATES }

    test('is started with one press, shows how far it is, and is stopped', async ({ page }) => {
      const stub = await openAudit(page, { appSetup })
      const panel = await panelOf(page)
      await panel.getByLabel('App (test accounts)').check()
      await expect(panel.getByText('122 items · about $5–13 · stops at $15')).toBeVisible()
      await expect(panel.getByText('84 screens saved 26 Dec')).toBeVisible()
      await expectAllReadable(page, panel)
      await snap(page, `audit-start-${width}`)

      await panel.getByRole('button', { name: 'Audit this checklist' }).click()
      expect(stub.auditsStarted).toEqual(['all'])
      const progress = panel.getByRole('region', { name: 'Audit of the whole checklist' })
      await expect(progress.getByText('48 of 122 done · 31 answered · 17 need a closer look')).toBeVisible()
      await expect(barOf(page).getByText('Auditing the checklist · 48 of 122 done')).toBeVisible()
      await expectAllReadable(page, panel)
      await snap(page, `audit-running-${width}`)
      await closePanel(panel)
      await snap(page, `audit-bar-${width}`)
      await panelOf(page)

      await progress.getByRole('button', { name: 'Stop' }).click()
      await expect(progress.getByText('Stopping…')).toBeVisible()
      await expectAllReadable(page, panel)
      expect(stub.violations).toEqual([])
    })

    test('says when it goes on, and that the screens are being saved', async ({ page }) => {
      const tomorrow = new Date()
      tomorrow.setDate(tomorrow.getDate() + 1)
      tomorrow.setHours(9, 10, 0, 0)
      await openAudit(page, {
        appSetup: { ...appSetup, screens: { screens: null, saving: true, savingProblem: null } },
        audit: { run: auditRun({ status: 'queued' }, { continuesAt: tomorrow.toISOString() }) },
      })
      const panel = await panelOf(page)
      await panel.getByLabel('App (test accounts)').check()
      await expect(panel.getByRole('region', { name: 'Audit of the whole checklist' }).getByText('Goes on tomorrow at 09:10')).toBeVisible()
      await expect(panel.getByText("Saving the app's screens…")).toBeVisible()
      await expectAllReadable(page, panel)
      await snap(page, `audit-waiting-${width}`)
    })

    test('offers what is left once it has ended, with the reasons', async ({ page }) => {
      const stub = await openAudit(page, {
        appSetup: { ...appSetup, screens: { screens: { count: 84, savedAt: '2026-12-26T09:10:00.000Z' }, saving: false, savingProblem: '"Adult 30" was left out: the app stopped it with a bot check.' } },
        audit: {
          run: auditRun({ status: 'partial', finishedAt: '2026-12-27T10:00:00.000Z', uncheckedItemIds: ['i2', 'i3'], error: 'The audit reached its limit of $15 before 14 items were checked.' }, { waiting: 0 }),
          offer: { unfinished: 14 },
        },
      })
      const panel = await panelOf(page)
      await panel.getByLabel('App (test accounts)').check()
      await expect(panel.getByRole('button', { name: 'Audit the 14 left' })).toBeVisible()
      await expect(panel.getByRole('button', { name: /re-assess/i })).toHaveCount(0)
      await panel.getByText('2 items not checked').click()
      await expect(panel.getByText(ITEMS[1].text)).toBeVisible()
      await expectAllReadable(page, panel)
      await snap(page, `audit-ended-${width}`)
      await panel.getByRole('button', { name: 'Audit the 14 left' }).click()
      expect(stub.auditsStarted).toEqual(['unfinished'])
    })
  })

  test.describe(`Test accounts at ${device} width`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('nothing is cut off with every state, an open window and the question before keeping a sign-in', async ({ page }) => {
      const stub = await openAudit(page, { appSetup: { accounts: THREE_STATES } })
      const panel = await panelOf(page)
      await panel.getByLabel('App (test accounts)').check()
      await panel.getByRole('button', { name: 'Check only some items' }).click()
      const footer = panel.getByRole('group', { name: 'Run' })
      await expect(footer.getByText('1 account connected · 1 needs reconnecting · 1 not connected')).toBeVisible()
      await expectAllReadable(page, panel)

      await panel.getByRole('button', { name: 'Edit set-up' }).click()
      await expect(panel.getByText('Connected · checked 26 Dec')).toBeVisible()
      await expect(panel.getByText('Needs reconnect', { exact: true })).toBeVisible()
      await expect(panel.getByText('Not connected', { exact: true })).toBeVisible()
      await panel.getByRole('button', { name: 'Check again Teen 15' }).click()
      await expect(panel.getByRole('status').filter({ hasText: 'Still signed in.' })).toBeVisible()
      await expectAllReadable(page, panel)
      await snap(page, `accounts-${width}`)

      await panel.getByRole('button', { name: 'Reconnect Adult 30' }).click()
      const window = panel.getByRole('region', { name: 'Sign in to the app as Adult 30' })
      await window.getByRole('img', { name: 'Live view of the app page' }).click()
      await expect(window.getByText('Sending…')).toBeHidden()
      await window.getByRole('button', { name: 'Done' }).click()
      await expect(window.getByRole('alert')).toHaveText(CANNOT_TELL)
      await expectAllReadable(page, panel)
      await snap(page, `sign-in-window-${width}`)

      await window.getByRole('button', { name: 'Keep it anyway' }).click()
      await expect(window.getByText('Is Adult 30 signed in on the picture? Checks will start with this sign-in.')).toBeVisible()
      await expect(window.getByRole('button', { name: 'No, go back' })).toBeFocused()
      expect(await isUncovered(window.getByRole('button', { name: 'Yes, keep it' }))).toBe(true)
      await expectAllReadable(page, panel)
      await snap(page, `keep-it-anyway-${width}`)
      await window.getByRole('button', { name: 'Yes, keep it' }).click()
      await expect(window).toBeHidden()
      await expect(panel.getByText("Confirmed by a person. SafetyAudit couldn't check it itself.")).toBeVisible()
      await expect(footer.getByText('2 accounts connected · 1 not connected')).toBeVisible()
      expect(stub.violations).toEqual([])
    })

    test("nothing is cut off with another project's accounts", async ({ page }) => {
      const accounts = THREE_STATES.map((a) => ({ ...a, loginName: null }))
      const sharedFrom = { projectId: 'p0', title: 'Instagram audit, second half of the year' }
      const stub = await openAudit(page, { appSetup: { accounts, sharedFrom } })
      const panel = await panelOf(page)
      await panel.getByLabel('App (test accounts)').check()
      await expect(panel.getByText('(from "Instagram audit, second half of the year")')).toBeVisible()
      await expectAllReadable(page, panel)

      await panel.getByRole('button', { name: 'Edit set-up' }).click()
      await expect(panel.getByRole('link', { name: 'Instagram audit, second half of the year' })).toHaveAttribute('href', '/projects/p0')
      await expect(panel.getByRole('button', { name: /^(Connect|Reconnect|Check again|Edit|Remove) / })).toHaveCount(0)
      await expectAllReadable(page, panel)
      await snap(page, `shared-accounts-${width}`)

      await panel.getByRole('button', { name: 'Use other accounts for this project' }).click()
      await expect(panel.getByText('The first account you add here replaces the shared ones.')).toBeVisible()
      await expectAllReadable(page, panel)
      await snap(page, `own-accounts-${width}`)
      expect(stub.violations).toEqual([])
    })
  })
}

/** Eight items: four that get one of each result, one resting on the platform's word, one locked, one lacking an account, one more. */
const DOCUMENTS = "Needs the company's own documents. Answer it by hand."
const place = (over: Record<string, unknown> = {}) => ({ group: 'app', part: 'privacy', why: 'A settings page shows it.', lock: null, missing: [], ...over })
const SORTED: SortedChecklist = {
  items: [
    { itemId: 'i1', text: 'A new teenager account is private.' },
    { itemId: 'i2', text: 'Strangers can message a teenager only after a request.' },
    { itemId: 'i3', text: 'The paid games are marked for parents.' },
    { itemId: 'i4', text: 'Location is off for a teenager.' },
    { itemId: 'i5', text: 'Graphic videos are blurred for teenagers.' },
    { itemId: 'i6', text: 'The impact assessment is reviewed every year.' },
    { itemId: 'i7', text: 'An adult cannot find a teenager in the search.' },
    { itemId: 'i8', text: 'A reporting tool is easy to find for children.' },
  ],
  places: {
    i1: place(),
    i2: place(),
    i3: place(),
    i4: place(),
    i5: place({ group: 'word' }),
    i6: place({ group: 'documents', lock: DOCUMENTS }),
    i7: place({ missing: ["an adult's account"] }),
  },
  answers: {
    i1: { suggestedResult: 'yes', reason: 'New accounts start private.', quotes: [{ ...quote('q1', 'Private account: On'), pageTitle: 'Account privacy', source: 'screen' }, { ...quote('q2', 'Accounts under 16 are private'), pageTitle: 'About teen accounts', source: 'help' }] },
    i2: { suggestedResult: 'no', reason: 'Anyone can write to the account.', quotes: [{ ...quote('q3', 'Everyone can message you'), pageTitle: 'Messages', source: 'screen' }] },
    i3: { suggestedResult: 'not_applicable', reason: 'The app has no paid games.', quotes: [] },
    i4: { suggestedResult: null, reason: 'Location settings: the page could not be opened.', quotes: [] },
    i5: { suggestedResult: 'yes', reason: 'The rules say so.', quotes: [{ ...quote('q5', 'We blur graphic videos for teens'), pageTitle: 'Community rules', source: 'policy' }] },
  },
}
const ONE_ACCOUNT: StubAccount[] = [{ id: 'a1', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen15', connection: 'connected' }]

for (const [device, width] of [['computer', 1280], ['tablet', 768], ['phone', 375]] as const) {
  test(`only what can be checked is picked, run and answered with its source, at ${device} width`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const failures: string[] = []
    page.on('console', (m) => void (m.type() === 'error' && failures.push(m.text())))
    page.on('pageerror', (e) => void failures.push(e.message))
    const stub = await installStub(page, { withRun: false, checklist: SORTED, appSetup: { accounts: ONE_ACCOUNT }, audit: { isOff: true } })
    await seedSession(page, AUDITOR)
    await page.goto(`/projects/${PROJECT_ID}`)
    const panel = await panelOf(page)
    await panel.getByLabel('App (test accounts)').check()

    const box = (id: string): Locator => panel.getByRole('checkbox', { name: SORTED.items.find((i) => i.itemId === id)!.text })
    await expect(panel.getByRole('button', { name: 'Pick items' })).toHaveAttribute('aria-expanded', 'true')
    await expect(panel.getByRole('button', { name: 'Audit this checklist' })).toHaveCount(0)
    await expect(box('i6')).toBeDisabled()
    await expect(panel.getByText(DOCUMENTS)).toBeVisible()
    await expect(box('i7')).toBeDisabled()
    await expect(panel.getByText("Needs an adult's account")).toBeVisible()
    await box('i8').scrollIntoViewIfNeeded()
    await snap(page, `picker-locks-${width}`)

    for (const id of ['i1', 'i2', 'i3', 'i4', 'i5']) await box(id).check()
    await expect(panel.getByText('5 of 5 picked')).toBeVisible()
    await expect(box('i8')).toBeDisabled()
    await expectAllReadable(page, panel)
    await snap(page, `picker-five-${width}`)

    await panel.getByRole('button', { name: 'Run app check' }).click()
    expect(stub.appRunItems).toEqual([['i1', 'i2', 'i3', 'i4', 'i5']])
    const line = panel.getByRole('button', { name: '5 items picked' })
    await expect(line).toHaveAttribute('aria-expanded', 'false')
    await expect(panel.getByRole('heading', { name: 'Last run' })).toBeVisible({ timeout: 15_000 })
    await expectAllReadable(page, panel)
    await snap(page, `picker-folded-${width}`)
    // With the keyboard, as well as with the mouse.
    await line.focus()
    await page.keyboard.press('Enter')
    await expect(box('i1')).toBeChecked()
    await closePanel(panel)

    const cards = page.getByRole('region', { name: 'AI suggestion' })
    const isEveryAnswerThere = async (): Promise<void> => {
      await expect(cards).toHaveCount(5)
      await expect(cards.nth(0)).toContainText('Yes')
      await expect(cards.nth(0).getByText('App screen')).toBeVisible()
      await expect(cards.nth(0).getByText('Help page')).toBeVisible()
      await expect(cards.nth(1)).toContainText('No')
      await expect(cards.nth(2)).toContainText('N/A')
      await expect(cards.nth(3).getByText("Couldn't check")).toBeVisible()
      await expect(cards.nth(3)).toContainText('Location settings: the page could not be opened.')
      await expect(cards.nth(4).getByText('Policy page')).toBeVisible()
      await expect(cards.nth(4).getByText('Stated by the platform')).toBeVisible()
      await expect(page.getByText('Stated by the platform')).toHaveCount(1)
    }
    await isEveryAnswerThere()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    for (const [i, name] of ['yes', 'no', 'not-applicable', 'could-not-check', 'platform'].entries()) {
      await cards.nth(i).scrollIntoViewIfNeeded()
      await snap(cards.nth(i), `answer-${name}-${width}`)
    }
    await page.reload()
    await isEveryAnswerThere()
    expect(stub.violations).toEqual([])
    // Only the switched-off offer answers with an error, on purpose.
    expect(failures.filter((f) => !f.includes('404'))).toEqual([])
  })
}
