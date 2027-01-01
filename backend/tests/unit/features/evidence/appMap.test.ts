import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auditMemoryOf, type AuditMemory } from '../../../../src/features/evidence/appAuditItem.js'
import { LOOKED_ONLY } from '../../../../src/features/evidence/appLookOnly.js'
import { appMapOf, readMapPages, type AppMap } from '../../../../src/features/evidence/appMap.js'
import type { AppSource, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { bookOf } from '../../../../src/features/evidence/mapPrompt.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import { createJudgeKit, PRIVATE_ITEM, PRIVATE_TEXT, type JudgeKit } from '../../../fixtures/judgeKit.js'
import { finishedSaving, SAVED_APP, saveHelpPage, savePages, saveSweep } from '../../../fixtures/savedScreens.js'

/** Every saved page of an app in one map, from memory stores: no app and no AI. */
const APP: AppSource = { id: 'app-1', projectId: PROJECT_ID, appUrl: `${SAVED_APP}/start`, loginDomains: [], sharedFromProjectId: null, updatedBy: null, updatedAt: '2026-01-01T00:00:00.000Z' }
const account = (id: string, label: string, handles: string[] = []): TestAccount => ({
  id,
  projectId: PROJECT_ID,
  label,
  ageGroup: 'under_18',
  age: 15,
  loginName: `${id}@example.test`,
  passwordCiphertext: 'sealed',
  handles,
  untouched: false,
  connection: 'connected',
  connectionNote: null,
  connectionCheckedAt: null,
  passwordTriedAt: null,
  createdBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})
const TEEN = account('acc-teen', 'Teen 15', ['quiet.teen'])
const ADULT = account('acc-adult', 'Adult 30')
const PLENTY = 150_000

let kit: JudgeKit
let saving: EvidenceRun

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  kit = await createJudgeKit()
  saving = await finishedSaving(kit, { app: APP, who: [TEEN, ADULT] })
})
afterEach(() => vi.restoreAllMocks())

const memoryOf = (): Promise<AuditMemory> => auditMemoryOf(kit.ctx, kit.appRepo, { source: APP, accounts: [TEEN, ADULT] }, 'The app')
const mapOf = async (): Promise<AppMap> => appMapOf(kit.ctx, await memoryOf())
const textsOf = (map: AppMap): string[] => map.pages.flatMap((p) => p.passages.map((x) => x.text))

describe('the map of an app', () => {
  it('holds the screens of every account, the help pages and the policy pages', async () => {
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/privacy', title: 'Privacy', texts: [PRIVATE_TEXT] }])
    await savePages(kit, saving.id, ADULT, [{ at: '/settings/alerts', title: 'Alerts', texts: ['Quiet hours are off.'] }])
    await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/teens', title: 'Teens', texts: ['Teen accounts start private.'] })
    await saveHelpPage(kit, saving.id, { at: 'https://www.app.test/legal/privacy-policy', title: 'Privacy policy', texts: ['We keep your data for two years.'] })
    const map = await mapOf()
    expect(map.pages.map(({ kind, title, account }) => [kind, title, account])).toEqual([
      ['screen', 'Privacy', 'Teen 15'],
      ['screen', 'Alerts', 'Adult 30'],
      ['help', 'Teens', null],
      ['policy', 'Privacy policy', null],
    ])
    expect(map.pages[0]?.screenshotPath).toMatch(/^shots\//)
  })

  it('holds a page that was saved twice once, as it was last', async () => {
    const [, last] = await savePages(kit, saving.id, TEEN, [{ at: '/a', texts: [PRIVATE_TEXT] }, { at: '/b', texts: [PRIVATE_TEXT] }])
    const map = await mapOf()
    expect(map.pages.map((p) => p.pageId)).toEqual([last?.pageId])
  })

  it('counts the clicks to a screen, but not to another site\'s page at the same path', async () => {
    await savePages(kit, saving.id, TEEN, [
      { at: '/', texts: ['Welcome.'], controls: ['e1 link "Safety"'], action: { type: 'switch_account', account: 'Teen 15' } },
      { at: '/safety', texts: ['Block someone here.'], action: { type: 'click', ref: 'e1' } },
    ])
    await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/safety', title: 'Safety', texts: ['How blocking works.'] })
    expect((await mapOf()).pages.map((p) => [p.kind, p.clicks])).toEqual([['screen', 0], ['screen', 1], ['help', undefined]])
  })

  it('keeps the shortest known way to a page that was saved again', async () => {
    await savePages(kit, saving.id, TEEN, [
      { at: '/', texts: ['Welcome.'], controls: ['e1 link "Safety"'], action: { type: 'switch_account', account: 'Teen 15' } },
      { at: '/safety', texts: ['Block someone here.'], controls: ['e1 link "1 new message"'], action: { type: 'click', ref: 'e1' } },
      { at: '/safety', texts: ['Block someone here.'], controls: ['e1 link "2 new messages"'] },
    ])
    expect((await mapOf()).pages.map((p) => [p.url.replace(SAVED_APP, ''), p.clicks])).toEqual([['/', 0], ['/safety', 1]])
  })

  it('counts the clicks to a public page that a screen links to, also when the link is sent on to another address', async () => {
    await savePages(kit, saving.id, TEEN, [
      { at: '/', texts: ['Welcome.'], controls: [`e1 link "Privacy Policy" → ${SAVED_APP}/legal/privacy`], action: { type: 'switch_account', account: 'Teen 15' } },
    ])
    await saveHelpPage(kit, saving.id, { at: '/legal/privacy', movedTo: `${SAVED_APP}/legal/page/privacy/en`, title: 'Privacy policy', texts: ['We keep your data.'] })
    await saveHelpPage(kit, saving.id, { at: '/legal/cookies', title: 'Cookies', texts: ['We use cookies.'] })
    expect((await mapOf()).pages.map((p) => [p.title, p.clicks])).toEqual([[expect.anything(), 0], ['Privacy policy', 1], ['Cookies', undefined]])
  })

  it('says of a deletion screen that it was only looked at', async () => {
    await savePages(kit, saving.id, TEEN, [{ at: '/settings', texts: ['Delete your account?'], note: `${LOOKED_ONLY}.` }, { at: '/alerts', texts: ['Quiet hours.'] }])
    const map = await mapOf()
    expect(map.pages.map((p) => p.lookedOnly === true)).toEqual([true, false])
    expect(bookOf(map, map.pages.flatMap((p) => p.passages), { platform: 'The app', accounts: [], names: [] }).text.match(/"lookedOnly":true/g)).toHaveLength(1)
  })

  it("leaves SafetyAudit's own step lines out, and what the AI typed in them", async () => {
    await savePages(kit, saving.id, TEEN, [{ at: '/search', texts: ['No results.'], action: { type: 'type', element: 'e1', text: 'parental controls' } as never }])
    expect(textsOf(await mapOf())).toEqual(['No results.'])
  })

  it('holds both versions of a settings page that differs per visit, and says which is of another visit', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 60_000 })
    const before = await finishedSaving(kit, { app: APP, who: [TEEN] })
    await savePages(kit, before.id, TEEN, [{ at: '/settings', texts: ['Private account. Only approved people follow you.'] }])
    await saveSweep(kit, before.id, TEEN, ['Privacy'])
    vi.useRealTimers()
    const last = await finishedSaving(kit, { app: APP, who: [TEEN] })
    await savePages(kit, last.id, TEEN, [{ at: '/settings', texts: ['Direct messages. Who can message you.'] }])
    await saveSweep(kit, last.id, TEEN, ['Privacy'])
    const memory = await memoryOf()
    const map = await appMapOf(kit.ctx, memory)
    expect(map.pages.map((p) => [p.passages[0]?.text.split('.')[0], p.otherVisit === true])).toEqual([['Private account', true], ['Direct messages', false]])
    const { text } = bookOf(map, map.pages.flatMap((p) => p.passages), { platform: 'The app', accounts: [], names: [] })
    expect(text.match(/"otherVisit":"\d{4}-\d\d-\d\dT\d\d:\d\d"/g)).toHaveLength(1)
  })

  it('knows for which accounts every settings section was opened, with the record of it', async () => {
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/alerts', texts: ['Quiet hours are on.'] }])
    await saveSweep(kit, saving.id, TEEN, ['Alerts'])
    const map = await mapOf()
    expect(map.sweeps.map((s) => s.account)).toEqual(['Teen 15'])
    expect(map.sweeps[0]?.passage.text).toContain('Every settings section found was opened.')
  })
})

describe('a record that all settings were opened', () => {
  const memoryAt = (now: number) => {
    const ctx = { ...kit.ctx, deps: { ...kit.ctx.deps, now: () => now } }
    return auditMemoryOf(ctx, kit.appRepo, { source: APP, accounts: [TEEN] }, 'The app').then(async (memory) => ({ memory, map: await appMapOf(ctx, memory) }))
  }

  it('counts for a week; after that the settings are opened again, and the screens stay in use', async () => {
    saving = await finishedSaving(kit, { app: APP, who: [TEEN], state: { swept: [`${TEEN.id}|alerts`] } })
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/alerts', texts: ['Quiet hours are on.'] }])
    await saveSweep(kit, saving.id, TEEN, ['Alerts'])
    const day = 24 * 60 * 60 * 1000
    const soon = await memoryAt(Date.now() + 6 * day)
    expect([soon.map.sweeps.length, soon.memory.swept.size]).toEqual([1, 1])
    const late = await memoryAt(Date.now() + 8 * day)
    expect([late.map.sweeps.length, late.memory.swept.size]).toEqual([0, 0])
    expect(late.map.pages).toHaveLength(1)
  })
})

describe('what is read of the map', () => {
  it('is every page, in the same order for every item, when all of it fits', async () => {
    await savePages(kit, saving.id, TEEN, [{ at: '/a', texts: ['First page.'] }, { at: '/b', texts: [PRIVATE_TEXT] }])
    const map = await mapOf()
    const other = { ...PRIVATE_ITEM, id: 'i2', text: 'Can a page be the first?' }
    const read = readMapPages(map, PRIVATE_ITEM, PLENTY)
    expect(read.leftOut).toEqual([])
    expect(read.passages.map((p) => p.text)).toEqual(['First page.', PRIVATE_TEXT])
    expect(readMapPages(map, other, PLENTY).passages).toEqual(read.passages)
  })

  it('is the best fitting pages when it does not fit, and says what was left out', async () => {
    const others = Array.from({ length: 8 }, (_, i) => ({ at: `/section-${i}`, title: `Section ${i}`, texts: [`Colours number ${i}: ${'blue green red '.repeat(20)}`] }))
    await savePages(kit, saving.id, TEEN, [...others, { at: '/privacy', title: 'Privacy', texts: [PRIVATE_TEXT] }])
    const read = readMapPages(await mapOf(), PRIVATE_ITEM, 200)
    expect(read.passages[0]?.text).toBe(PRIVATE_TEXT)
    expect(read.leftOut.length).toBeGreaterThan(0)
    expect(read.leftOut.map((p) => p.title)).not.toContain('Privacy')
  })
})
