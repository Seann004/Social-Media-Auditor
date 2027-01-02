import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectState } from '../../../../src/features/evidence/appCollect.js'
import { areFresh, pickSavedScreens, savedScreensOf, type SavedScreens } from '../../../../src/features/evidence/appLibrary.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import type { AppSource, AppStep, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { RunPatch } from '../../../../src/features/evidence/repository.js'
import type { EvidenceRun, Passage } from '../../../../src/features/evidence/types.js'
import { makeAccount, PROJECT_ID } from '../../../fixtures/appWorld.js'
import { finishedSaving, SAVED_APP, savePages, saveSweep, type SavedStores } from '../../../fixtures/savedScreens.js'

/** Which screens an audit reads: per account its newest complete walk, and of those the ones that fit an item. */
const DAY = 86_400_000
const NOW = Date.parse('2026-12-27T12:00:00.000Z')
const daysAgo = (days: number): number => NOW - days * DAY

const APP: AppSource = { id: 'app-1', projectId: PROJECT_ID, appUrl: `${SAVED_APP}/start`, loginDomains: [], sharedFromProjectId: null, updatedBy: null, updatedAt: '2026-01-01T00:00:00.000Z' }
const KEY = randomBytes(32)
const account = (id: string, label: string, over: Partial<TestAccount> = {}): TestAccount => ({
  ...makeAccount({ id, label, ageGroup: 'under_18', age: 15, loginName: `${id}@example.test`, handles: [] }, 'Pass-111', KEY),
  connection: 'connected',
  ...over,
})
const TEEN = account('teen', 'Teen 15')
const ADULT = account('adult', 'Adult 30', { ageGroup: 'adult', age: 30 })

let stores: SavedStores

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  stores = { repo: createMemoryRepository(), appRepo: createMemoryAppRepository() }
})

afterEach(() => {
  vi.useRealTimers()
})

/** A run that saved screens so many days ago: `walked` ended its walks, `notes` says why one ended early. */
async function aSaving(days: number, state: Partial<CollectState> = {}, { who = [TEEN, ADULT], app = APP, project, ...patch }: RunPatch & { who?: TestAccount[]; app?: AppSource; project?: string } = {}): Promise<EvidenceRun> {
  vi.setSystemTime(daysAgo(days))
  return finishedSaving(stores, { app, who, project, state: { walked: [], ...state }, patch })
}

const read = async (accounts: TestAccount[] = [TEEN, ADULT], source: AppSource = APP): Promise<SavedScreens> => {
  vi.setSystemTime(NOW)
  return savedScreensOf(stores, PROJECT_ID, { source, accounts })
}
/** The addresses of an account's saved screens, in the order they were saved. */
async function screensOf(screens: SavedScreens, who: TestAccount): Promise<string[]> {
  const steps = screens.walks.find((w) => w.accountId === who.id)?.steps ?? []
  const pages = new Map((await stores.repo.getPageSummaries(steps.flatMap((s) => s.pageId ?? []))).map((p) => [p.id, p]))
  return steps.map((s) => new URL(pages.get(s.pageId!)!.url).pathname)
}

describe('the saved screens an audit reads', () => {
  it("are each account's newest complete walk, also when those are of different runs", async () => {
    const older = await aSaving(3, { walked: ['teen', 'adult'], swept: ['teen|/old', 'adult|/settings/alerts'] })
    await savePages(stores, older.id, TEEN, [{ at: '/old' }])
    await savePages(stores, older.id, ADULT, [{ at: '/settings/alerts' }, { at: '/explore' }])
    const newer = await aSaving(1, { walked: ['teen'], swept: ['teen|/settings/privacy'] })
    await savePages(stores, newer.id, TEEN, [{ at: '/settings/privacy' }])

    const screens = await read()
    expect(await screensOf(screens, TEEN)).toEqual(['/settings/privacy'])
    expect(await screensOf(screens, ADULT)).toEqual(['/settings/alerts', '/explore'])
    expect(screens.walks.map((w) => [w.accountId, w.runId, w.isComplete])).toEqual([['teen', newer.id, true], ['adult', older.id, true]])
    expect(screens.runIds).toEqual([newer.id, older.id])
    expect([...screens.swept].sort()).toEqual(['adult|/settings/alerts', 'teen|/settings/privacy'])
    expect(screens).toMatchObject({ pageCount: 3, oldest: new Date(daysAgo(3)).toISOString() })
  })

  it('are none before anything was saved, and never those of another project', async () => {
    const elsewhere = await aSaving(1, { walked: ['teen'] }, { project: 'project-2' })
    await savePages(stores, elsewhere.id, TEEN, [{ at: '/settings/privacy' }])
    expect(await read()).toEqual({ walks: [], runIds: [], swept: new Set(), oldest: null, pageCount: 0 })
  })

  it('are also those of the project that holds the accounts, the newest walk of either', async () => {
    const shared = { ...APP, projectId: 'holder' }
    const held = await aSaving(2, { walked: ['teen'] }, { project: 'holder' })
    await savePages(stores, held.id, TEEN, [{ at: '/settings/privacy' }])
    expect(await screensOf(await read([TEEN], shared), TEEN)).toEqual(['/settings/privacy'])

    const own = await aSaving(1, { walked: ['teen'] })
    await savePages(stores, own.id, TEEN, [{ at: '/settings/alerts' }])
    expect(await screensOf(await read([TEEN], shared), TEEN)).toEqual(['/settings/alerts'])
  })

  it.each([
    ['a bot check', { walked: ['teen'], notes: { teen: 'Teen 15: The page asks to prove the visitor is human.' } }],
    ['a restart', { walking: 'teen', tries: { teen: 1 } }],
  ])('are still the complete ones before a walk that was cut short by %s', async (_what, cut) => {
    const complete = await aSaving(6, { walked: ['teen'] })
    await savePages(stores, complete.id, TEEN, [{ at: '/settings/privacy' }, { at: '/settings/alerts' }])
    const short = await aSaving(1, cut)
    await savePages(stores, short.id, TEEN, [{ at: '/settings/privacy' }])

    const screens = await read([TEEN])
    expect(screens.walks).toMatchObject([{ runId: complete.id, isComplete: true, triedAt: new Date(daysAgo(1)).toISOString() }])
    expect(screens.runIds).toEqual([complete.id])
    expect(await screensOf(screens, TEEN)).toEqual(['/settings/privacy', '/settings/alerts'])
  })

  it('are those of a walk that was cut short when there are no others, the newest that saved something', async () => {
    const early = await aSaving(5, { walked: ['teen'], notes: { teen: 'Teen 15: The page asks to prove the visitor is human.' } })
    await savePages(stores, early.id, TEEN, [{ at: '/settings/privacy' }])
    const later = await aSaving(2, { walked: ['teen'], notes: { teen: 'Teen 15: The page asks to prove the visitor is human.' } })
    await savePages(stores, later.id, TEEN, [{ at: '/captcha', outcome: 'blocked' }])

    const screens = await read([TEEN])
    expect(screens.walks).toMatchObject([{ runId: early.id, isComplete: false }])
    expect(await screensOf(screens, TEEN)).toEqual(['/settings/privacy'])
  })

  it('of a walk that was cut short leave its settings to be opened again', async () => {
    const run = await aSaving(1, { walked: ['teen', 'adult'], swept: ['teen|/settings', 'adult|/settings'], notes: { teen: 'Teen 15: The page reports suspicious activity or a locked account.' } })
    await savePages(stores, run.id, TEEN, [{ at: '/settings' }])
    await savePages(stores, run.id, ADULT, [{ at: '/settings' }])
    expect([...(await read()).swept]).toEqual(['adult|/settings'])
  })

  it('leave out a page that stopped the walk, and what belongs to no account', async () => {
    const run = await aSaving(1, { walked: ['teen'] })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }, { at: '/captcha', outcome: 'blocked' }])
    await stores.appRepo.addStep({ runId: run.id, itemId: null, position: 9, accountId: null, accountLabel: null, action: { type: 'back' }, line: 'x', outcome: 'done', refusalReason: null, pageId: 'help' })
    expect(await screensOf(await read(), TEEN)).toEqual(['/settings/privacy'])
  })

  it('of an account that needs reconnecting are its last ones', async () => {
    const run = await aSaving(1, { walked: ['teen'] })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }])
    expect(await screensOf(await read([account('teen', 'Teen 15', { connection: 'needs_reconnect' })]), TEEN)).toEqual(['/settings/privacy'])
  })

  it.each([
    ['another login name', { loginName: 'somebody.else@example.test' }],
    ['another age', { age: 17 }],
    ['another age group', { ageGroup: 'adult' }],
  ] as const)('are not those saved before the account got %s', async (_what, change) => {
    const run = await aSaving(1, { walked: ['teen'] })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }])
    expect((await read([{ ...TEEN, ...change }])).walks).toEqual([])
  })

  it('carry the label the account has now, whatever else was changed about it', async () => {
    const run = await aSaving(1, { walked: ['teen'] })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }])
    const [walk] = (await read([{ ...TEEN, label: 'Teen B', handles: ['b'], passwordCiphertext: 'x', connection: 'not_connected' }])).walks
    expect(walk.steps.map((s) => s.accountLabel)).toEqual(['Teen B'])
  })

  it('are not those of another app, once the project has another address', async () => {
    const run = await aSaving(1, { walked: ['teen'] })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }])
    expect((await read([TEEN], { ...APP, appUrl: 'https://www.other.test/start' })).walks).toEqual([])
    expect((await read([TEEN], { ...APP, appUrl: 'https://app.test/', loginDomains: ['id.test'] })).walks).toHaveLength(1)
  })

  it("leave out the page of a setting that the walk itself changed, but not the record of the settings", async () => {
    const run = await aSaving(1, { walked: ['teen', 'adult'] })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }, { at: '/settings/alerts?from=menu' }])
    await saveSweep(stores, run.id, TEEN, ['Privacy', 'Alerts'], '/settings/alerts')
    await savePages(stores, run.id, ADULT, [{ at: '/settings/alerts' }])
    await stores.appRepo.addChange({ runId: run.id, itemId: null, accountId: 'teen', accountLabel: 'Teen 15', pageUrl: `${SAVED_APP}/settings/alerts`, role: 'switch', control: 'Quiet mode', before: 'off', after: 'on', saveControl: null })
    const screens = await read()
    expect(await screensOf(screens, TEEN)).toEqual(['/settings/privacy', '/settings/alerts'])
    expect(screens.walks[0].steps[1].line).toContain('Every settings section found was opened.')
    // The other account's page on the same address shows its own setting, which nobody touched.
    expect(await screensOf(screens, ADULT)).toEqual(['/settings/alerts'])
    // The record of the settings is no screen of its own.
    expect(screens.pageCount).toBe(2)
  })

  it('are found while the run goes on with the next account', async () => {
    const run = await aSaving(0, { walked: ['teen'], walking: 'adult' }, { status: 'capturing' })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }])
    await savePages(stores, run.id, ADULT, [{ at: '/settings/alerts' }])
    expect((await read()).walks.map((w) => [w.accountId, w.isComplete])).toEqual([['teen', true], ['adult', false]])
  })

  it("are looked for in vain in a run whose progress can't be read", async () => {
    const run = await aSaving(1, {}, { jobState: { walked: 'teen' } })
    await savePages(stores, run.id, TEEN, [{ at: '/settings/privacy' }])
    expect((await read()).walks).toEqual([])
  })
})

describe('whether the saved screens are fresh', () => {
  const walk = (accountId: string, savedDays: number, { isComplete = true, triedDays = savedDays } = {}) => ({
    accountId, runId: 'run-1', isComplete, savedAt: new Date(daysAgo(savedDays)).toISOString(), triedAt: new Date(daysAgo(triedDays)).toISOString(), steps: [],
  })
  const screensWith = (...walks: ReturnType<typeof walk>[]): SavedScreens => ({ walks, runIds: [], swept: new Set(), oldest: null, pageCount: 0 })

  it.each([
    ['6 days old', [walk('teen', 6)], true],
    ['8 days old', [walk('teen', 8)], false],
    ['missing for one connected account', [walk('adult', 1)], false],
    ['old for one of two accounts', [walk('teen', 1), walk('adult', 8)], false],
    ['cut short two days ago', [walk('teen', 2, { isComplete: false })], false],
    ['cut short today: trying again at once would end the same', [walk('teen', 0.5, { isComplete: false })], true],
    ['8 days old, with a walk today that was cut short', [walk('teen', 8, { triedDays: 0.5 })], true],
  ])('%s', (_what, walks, expected) => {
    const connected = walks.length === 2 ? ['teen', 'adult'] : ['teen']
    expect(areFresh(screensWith(...walks), connected, NOW)).toBe(expected)
  })

  it("doesn't ask about accounts that aren't connected", () => {
    expect(areFresh(screensWith(walk('teen', 1), walk('adult', 20)), ['teen'], NOW)).toBe(true)
  })
})

describe('the saved screens that fit an item', () => {
  const ITEM: AssessItem = { id: 'item-1', guidelineId: 'g-1', category: 'Privacy', name: 'Disappearing messages', text: 'Can a teenager turn on disappearing messages?', helpText: null }

  const step = (n: number, over: Partial<AppStep> = {}): AppStep => ({
    id: `step-${n}`, runId: 'run-1', itemId: null, position: n, accountId: 'teen', accountLabel: 'Teen 15', action: { type: 'open_link', url: `${SAVED_APP}/${n}` }, line: `Step ${n}`,
    outcome: 'done', refusalReason: null, pageId: `page-${n}`, createdAt: new Date(NOW).toISOString(), ...over,
  })
  /** A text that starts with a control's number (`e1 link "…"`) is a page's list of controls. */
  const kindOf = (text: string): Passage['kind'] => (/^e\d+ /.test(text) ? 'controls' : 'text')
  const passagesOf = (texts: Record<string, string[]>): ReadonlyMap<string, readonly Passage[]> =>
    new Map(Object.entries(texts).map(([pageId, list]) => [pageId, [`Step of ${pageId}`, ...list].map((text, position) => ({ id: `${pageId}-${position}`, pageId, position, kind: kindOf(text), text }))]))
  const many = Array.from({ length: 100 }, (_, i) => step(i + 1))
  const texts = Object.fromEntries(many.map((s) => [s.pageId as string, [`Setting number ${s.position}`, 'Settings menu']]))

  it('are at most 60, with the one that holds its words nearest to the question', () => {
    const picked = pickSavedScreens(ITEM, many, passagesOf({ ...texts, 'page-17': ['Disappearing messages: off'] }))
    expect(picked).toHaveLength(60)
    expect(picked.at(-1)?.pageId).toBe('page-17')
    expect(pickSavedScreens(ITEM, many, passagesOf(texts), 5)).toHaveLength(5)
  })

  it('come with every record of the settings walks, however old, and with each of them once', async () => {
    const sweeps = [await saveSweep(stores, 'run-1', TEEN, ['Privacy']), await saveSweep(stores, 'run-1', ADULT, ['Privacy'])]
    // The page a walk ended on may hold the item's words itself.
    const ownPages = Object.fromEntries(sweeps.map((s) => [s.pageId as string, ['Disappearing messages: off']]))
    const picked = pickSavedScreens(ITEM, [...sweeps, ...many], passagesOf({ ...texts, ...ownPages }))
    expect(picked).toHaveLength(62)
    expect(picked.slice(0, 2)).toEqual(sweeps)
    expect(new Set(picked).size).toBe(62)
  })

  it("don't count words that only the app's menu holds, which is on every page", () => {
    const menu = 'e1 link "Disappearing messages"\ne2 link "Privacy"'
    const withMenu = Object.fromEntries(many.map((s) => [s.pageId as string, [`Setting number ${s.position}`, menu]]))
    const picked = pickSavedScreens(ITEM, many, passagesOf({ ...withMenu, 'page-40': ['Messages disappear after 24 hours', menu] }), 3)
    expect(picked.map((s) => s.pageId)).toContain('page-40')
  })

  it('count a page that was saved again with the same text once, as its newest copy, but per account', () => {
    const again = step(101, { pageId: 'again' })
    const adults = step(102, { pageId: 'adults', accountId: 'adult', accountLabel: 'Adult 30' })
    const same = Object.fromEntries(['page-17', 'again', 'adults'].map((pageId) => [pageId, ['Disappearing messages: off']]))
    const picked = pickSavedScreens(ITEM, [...many, again, adults], passagesOf({ ...texts, ...same }), 3).map((s) => s.pageId)
    expect(picked.slice(1).sort()).toEqual(['adults', 'again'])
    expect(picked).not.toContain('page-17')
  })

  it("leave out a page whose text wasn't stored", () => {
    expect(pickSavedScreens(ITEM, [step(1), step(2)], passagesOf({ 'page-2': ['Disappearing messages: off'] })).map((s) => s.pageId)).toEqual(['page-2'])
  })
})
