import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type { CollectState } from '../../../../src/features/evidence/appCollect.js'
import { savedScreensOf } from '../../../../src/features/evidence/appLibrary.js'
import type { AppSource, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import { addsTo, contentOf, withOtherVisits } from '../../../../src/features/evidence/appVersions.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import { finishedSaving, SAVED_APP, savePages, saveSweep, type SavedPage, type SavedStores } from '../../../fixtures/savedScreens.js'

/** An app that shows an account one version of its settings on one visit, and another on the next. */
const DAY = 86_400_000
const NOW = Date.parse('2026-12-27T12:00:00.000Z')
const APP: AppSource = { id: 'app-1', projectId: PROJECT_ID, appUrl: `${SAVED_APP}/start`, loginDomains: [], sharedFromProjectId: null, updatedBy: null, updatedAt: '2026-01-01T00:00:00.000Z' }
const account = (id: string, label: string): TestAccount => ({
  id, projectId: PROJECT_ID, label, ageGroup: 'under_18', age: 15, loginName: `${id}@example.test`, passwordCiphertext: 'sealed', handles: [], untouched: false,
  connection: 'connected', connectionNote: null, connectedAt: null, lastUsedAt: null, signInCiphertext: null, passwordTriedAt: null, createdBy: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}) as unknown as TestAccount
const TEEN = account('teen', 'Teen 15')
const ADULT = account('adult', 'Adult 30')
const PRIVATE = 'Discoverability. Private account. Only people you approve can follow you.'
const MESSAGES = 'Discoverability. Direct messages. Who can send you messages.'

let stores: SavedStores
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  stores = { repo: createMemoryRepository(), appRepo: createMemoryAppRepository() }
})
afterEach(() => vi.useRealTimers())

interface Visit {
  who?: TestAccount
  /** The app's main pages, which a walk opens after the settings. */
  after?: SavedPage[]
  state?: Partial<CollectState>
}
/** A visit that opened these settings pages so many days ago. */
async function aVisit(daysAgo: number, pages: SavedPage[], { who = TEEN, after = [], state }: Visit = {}) {
  vi.setSystemTime(NOW - daysAgo * DAY)
  const run = await finishedSaving(stores, { app: APP, who: [TEEN, ADULT], state })
  await savePages(stores, run.id, who, [{ at: '/start', texts: ['Welcome.'] }])
  const steps = await savePages(stores, run.id, who, pages)
  await saveSweep(stores, run.id, who, ['Privacy'])
  await savePages(stores, run.id, who, after)
  return { run, steps }
}
async function read(accounts = [TEEN], now = NOW) {
  vi.setSystemTime(now)
  const setup = { source: APP, accounts }
  return withOtherVisits(stores, PROJECT_ID, setup, await savedScreensOf(stores, PROJECT_ID, setup), now)
}
const othersOf = async (now = NOW): Promise<(string | null)[]> => (await read([TEEN], now)).walks.flatMap((w) => w.otherVisits.map((s) => s.pageId))

describe('the saved screens of an app that shows its settings in more than one version', () => {
  it('also hold the version of an earlier visit, once', async () => {
    await aVisit(5, [{ at: '/settings', texts: [PRIVATE] }])
    const { steps } = await aVisit(4, [{ at: '/settings', texts: [PRIVATE] }, { at: '/settings', texts: ['Private account. Only people you approve can follow you.'] }])
    const { run } = await aVisit(1, [{ at: '/settings', texts: [MESSAGES] }])
    expect(await othersOf()).toEqual([steps[0]!.pageId])
    const { walks, runIds } = await read()
    expect(walks[0]!.otherVisits[0]!.accountLabel).toBe('Teen 15')
    expect(runIds).toEqual([run.id])
  })

  it('also hold it for a project that uses the accounts of another one', async () => {
    const { steps } = await aVisit(4, [{ at: '/settings', texts: [PRIVATE] }])
    await aVisit(1, [{ at: '/settings', texts: [MESSAGES] }])
    vi.setSystemTime(NOW)
    const setup = { source: APP, accounts: [TEEN] }
    const { walks } = await withOtherVisits(stores, 'a-sharing-project', setup, await savedScreensOf(stores, 'a-sharing-project', setup), NOW)
    expect(walks.flatMap((w) => w.otherVisits.map((s) => s.pageId))).toEqual([steps[0]!.pageId])
  })

  it.each<[string, number, string, string]>([
    ['whose setting only has another value', 5, '/settings', 'Discoverability. Direct messages. Who can send you messages. Everyone.'],
    ['of more than a week ago', 8, '/settings', PRIVATE],
    ["that is the app's start page", 2, '/start', PRIVATE],
    ['that the newest visit did not open', 2, '/settings/old', PRIVATE],
  ])('leave out a page %s', async (_what, days, at, text) => {
    await aVisit(days, [{ at, texts: [text] }])
    await aVisit(1, [{ at: '/settings', texts: [MESSAGES] }, { at: '/start', texts: [MESSAGES] }])
    expect(await othersOf()).toEqual([])
  })

  it("leave out the app's main pages, which show something else on every visit", async () => {
    await aVisit(2, [{ at: '/settings', texts: [MESSAGES] }], { after: [{ at: '/explore', texts: ['A video about cats by somebody.'] }] })
    await aVisit(1, [{ at: '/settings', texts: [MESSAGES] }], { after: [{ at: '/explore', texts: ['Another clip on gardening.'] }] })
    expect(await othersOf()).toEqual([])
  })

  it('leave out what another account was shown, and a setting that the visit itself changed', async () => {
    await aVisit(3, [{ at: '/settings', texts: [PRIVATE] }], { who: ADULT })
    const { run } = await aVisit(2, [{ at: '/settings', texts: [PRIVATE] }])
    await stores.appRepo.addChange({ runId: run.id, itemId: null, accountId: 'teen', accountLabel: 'Teen 15', pageUrl: `${SAVED_APP}/settings`, role: 'switch', control: 'Private account', before: 'on', after: 'off', saveControl: null })
    await aVisit(1, [{ at: '/settings', texts: [MESSAGES] }])
    expect(await othersOf()).toEqual([])
  })

  it('leave out a later visit that was cut short: the walk in use is older, not in another version', async () => {
    await aVisit(3, [{ at: '/settings', texts: [MESSAGES] }])
    await aVisit(1, [{ at: '/settings', texts: [PRIVATE] }], { state: { notes: { teen: 'Teen 15: The page asks to prove the visitor is human.' } } })
    expect(await othersOf()).toEqual([])
  })
})

describe('what a page adds to others', () => {
  const page = (text: string, ...controls: string[]) => contentOf([{ kind: 'text', position: 1, text }, { kind: 'controls', position: 2, text: controls.join('\n') }])
  const MENTIONS = page('Your account. Keep private messages safe.', 'e1 button "Back"')
  it.each<[string, ReturnType<typeof page>, boolean]>([
    ['a setting whose words the others hold in other places', page('Private account', 'e4 checkbox "Private account" [on]'), true],
    ['only another button', page('Your account.', 'e4 button "Inbox"'), false],
    ['nothing', page('Your account.', 'e9 button "Back"'), false],
  ])('%s', (_what, one, expected) => expect(addsTo(one, MENTIONS)).toBe(expected))

  it('not the same setting in another state, or with another number in its name', () => {
    expect(addsTo(page('', 'e1 switch "Alerts 3" [off]'), page('', 'e7 switch "Alerts 12" [on]'))).toBe(false)
  })
})
