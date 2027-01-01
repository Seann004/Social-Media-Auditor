import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auditMemoryOf } from '../../../../src/features/evidence/appAuditItem.js'
import { createSessionPool, type AppSessionPool } from '../../../../src/features/evidence/appSession.js'
import { createSignInStore } from '../../../../src/features/evidence/appSignIn.js'
import type { AppAction, AppSource } from '../../../../src/features/evidence/appTypes.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { agentAccountOf } from '../../../../src/features/evidence/loginKind.js'
import { answerWithLiveProof, type LiveAnswer } from '../../../../src/features/evidence/proofCheck.js'
import { createMeter } from '../../../../src/features/evidence/runnerShared.js'
import type { ItemPlace } from '../../../../src/features/evidence/itemPlaceTypes.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { PROJECT_ID, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { connectAccount } from '../../../fixtures/connectedAccounts.js'
import { HELP_REPORT_TEXT, startHelpSite, type HelpSite } from '../../../fixtures/helpSite.js'
import { createJudgeKit, type JudgeKit } from '../../../fixtures/judgeKit.js'
import { mapAi, quoteOf, replying, type MapAi } from '../../../fixtures/mapAi.js'
import { item } from '../../../fixtures/runnerWorld.js'
import { finishedSaving, saveHelpPage, savePages, saveSweep } from '../../../fixtures/savedScreens.js'

/** The page an answer rests on is opened once more in the practice app before the answer is stored. */
const NOW = 'Hide posts that contain words you choose.'
const BEFORE = 'Posts with bad words are always hidden.'
const IN_SETTINGS: ItemPlace = { group: 'look', part: 'privacy', needs: [], measure: 'none', why: '', textHash: 'x' }
const WORDS: AssessItem = item('words', 'Safety', 'Can a teenager hide posts that contain certain words?')

let world: AppWorld
let help: HelpSite
let kit: JudgeKit
let saving: EvidenceRun
let app: AppSource
let pool: AppSessionPool
let opened: string[]
/** Adds a "Log in" button to every page the account opens, as an app does for a visitor. */
let isSignedOut: boolean

beforeEach(async () => {
  help = await startHelpSite()
  world = await startAppWorld({ extraPrivateHosts: [help.host] })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  kit = await createJudgeKit([WORDS])
  app = await kit.appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/landing`, loginDomains: [] }, null)
  await kit.appRepo.addTestAccount(world.teen)
  await connectAccount(world, kit.appRepo, world.teen)
  saving = await finishedSaving(kit, { app, who: [world.teen] })
  const signIns = createSignInStore({ repo: kit.appRepo, key: world.secretKey, projectId: PROJECT_ID, app })
  pool = createSessionPool({ browser: world.browser, baseGuard: world.baseGuard, app, accounts: [world.teen], secretKey: world.secretKey, signal: world.abort.signal, aborted: world.aborted, signIns })
  opened = []
  isSignedOut = false
  const open = pool.open.bind(pool)
  vi.spyOn(pool, 'open').mockImplementation(async (id) => {
    const session = await open(id)
    const read: typeof session.read = async () => {
      const view = await session.read()
      return isSignedOut ? { ...view, elements: [...view.elements, { ...view.elements[0]!, ref: 'log-in', role: 'button', name: 'Log in' }] } : view
    }
    return { ...session, read, gotoInApp: (url) => (opened.push(new URL(url).pathname), session.gotoInApp(url)) }
  })
})
afterEach(async () => {
  await pool.closeAll()
  await world.close()
  await help.close()
  vi.restoreAllMocks()
})

/** An AI that quotes whichever of the two sentences the pages hold. */
const quotingEither = (now: string = NOW): MapAi =>
  mapAi((q) => {
    const quotes = [...quoteOf(q, BEFORE), ...quoteOf(q, now)].slice(0, 1)
    return replying(quotes.length === 0 ? { finding: 'not_found' } : { quotes })
  })

const save = (text: string, action?: AppAction) => savePages(kit, saving.id, world.teen, [{ at: `${world.social.url}/filters`, title: 'Filters', texts: [text], action }])

async function answer(ai: MapAi, { connected = true, memory, cap = 400_000, place = null }: { place?: ItemPlace | null; connected?: boolean; memory?: LiveAnswer['memory']; cap?: number } = {}): Promise<LiveAnswer> {
  const ctx = { ...kit.ctx, browser: async () => world.browser, deps: { ...kit.ctx.deps, guard: world.baseGuard, app: { ...kit.ctx.deps.app!, verifyClaim: kit.secondCheck.current, askMap: ai.ask } } }
  const known = memory ?? (await auditMemoryOf(ctx, kit.appRepo, { source: app, accounts: [world.teen] }, 'The app'))
  const setup = { appRepo: kit.appRepo, pool, source: app, agents: [agentAccountOf(world.teen)], connected: new Set(connected ? [world.teen.id] : []) }
  return answerWithLiveProof(ctx, setup, { item: WORDS, memory: known, place, stoppedBy: null, meter: createMeter(), cap })
}

describe('the page an answer rests on', () => {
  it('is opened again, and the answer stays as it was when it still says so', async () => {
    await save(NOW)
    const ai = quotingEither()
    const { judgement, addition } = await answer(ai)
    expect(opened).toEqual(['/filters'])
    expect(judgement.result).toBe('yes')
    expect(addition).toBeNull()
    expect(ai.asked).toHaveLength(1)
  })

  it('is saved again when the words are gone, and the item is judged once more without the old page', async () => {
    await save(BEFORE)
    const ai = quotingEither()
    const { judgement } = await answer(ai)
    expect(ai.asked).toHaveLength(2)
    expect(JSON.stringify(ai.asked[1]?.pages)).not.toContain(BEFORE)
    expect(ai.asked[1]?.later?.gone).toHaveLength(1)
    expect((await judgement.store())?.quotes[0]).toMatchObject({ quoteText: NOW, verified: true })
    expect(await kit.appRepo.listSteps(kit.run.id, WORDS.id)).toHaveLength(1)
    // Read twice before its words count as gone; the page saved now isn't opened again.
    expect(opened).toEqual(['/filters', '/filters'])
  })

  /** A visit some minutes ago that saw the page with this text, and then the record that all settings were opened. */
  async function aVisit(minutesAgo: number, text: string): Promise<void> {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - minutesAgo * 60_000 })
    const visit = await finishedSaving(kit, { app, who: [world.teen] })
    await savePages(kit, visit.id, world.teen, [{ at: `${world.social.url}/filters`, title: 'Filters', texts: [text] }])
    await saveSweep(kit, visit.id, world.teen, ['Filters'])
    vi.useRealTimers()
  }
  const livePage = async (): Promise<string> => {
    const session = await pool.open(world.teen.id)
    await session.gotoInApp(`${world.social.url}/filters`)
    return (await session.read()).text
  }

  it('is not taken for gone when the app shows the version of another visit', async () => {
    await aVisit(20, `${BEFORE} Filters for comments and for messages.`)
    await aVisit(10, `Filters ${NOW} ${await livePage()}`)
    const ai = quotingEither()
    const { judgement, addition } = await answer(ai)
    expect(ai.asked).toHaveLength(1)
    expect(judgement).toMatchObject({ result: 'yes', proven: false })
    expect(addition).toMatch(/the app showed another version of it, without these words/)
    expect((await judgement.store())?.reason).toMatch(/on an earlier visit \(\d{1,2} \w+ \d{4}\), and not on the newest/)
  })

  it('is taken for gone when its own version has another value now', async () => {
    await aVisit(20, 'Something else entirely: birthdays, languages and colours.')
    await aVisit(10, `${await livePage()} ${BEFORE}`)
    const ai = quotingEither()
    await answer(ai)
    expect(ai.asked).toHaveLength(2)
  })

  it.each([
    ['one that rests on not finding it', true],
    ['none', false],
  ])('whose words are gone does not turn the answer into %s', async (_what, isSwept) => {
    await save(BEFORE)
    if (isSwept) await saveSweep(kit, saving.id, world.teen, ['Filters'])
    for (const n of [1, 2, 3]) await saveHelpPage(kit, saving.id, { at: `${help.url}/article-${n}`, title: `Help ${n}`, texts: [`Help text ${n}.`] })
    const ai = quotingEither('Words that no page holds.')
    const { judgement, addition } = await answer(ai, { place: IN_SETTINGS })
    expect(ai.asked).toHaveLength(2)
    expect(judgement).toMatchObject({ result: 'yes', verifiedAnswer: false, proven: false })
    expect(addition).toMatch(/Check this answer yourself/)
  })

  it('is not opened when no account is connected: the answer says when the page was saved', async () => {
    await save(NOW)
    const { judgement, addition } = await answer(quotingEither(), { connected: false })
    expect(opened).toEqual([])
    expect(judgement.result).toBe('yes')
    expect(addition).toMatch(/saved on \d{1,2} \w+ \d{4}/)
  })

  it('is not opened a second time in the same run', async () => {
    await save(NOW)
    const first = await answer(quotingEither())
    await answer(quotingEither(), { memory: first.memory })
    expect(opened).toEqual(['/filters'])
  })

  it('that only shows after a click is not taken for gone', async () => {
    await save(BEFORE, { type: 'click', ref: 'e1' })
    const ai = quotingEither()
    const { judgement, addition } = await answer(ai)
    expect(ai.asked).toHaveLength(1)
    expect(judgement.result).toBe('yes')
    expect(addition).toMatch(/saved on/)
  })

  it('on the help centre is not opened in the app', async () => {
    await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/words', texts: [NOW] })
    await save('Something else.')
    const { judgement, addition } = await answer(quotingEither())
    expect(judgement.result).toBe('yes')
    expect(opened).toEqual([])
    expect(addition).toMatch(/saved on/)
  })

  it('that is public is opened again without an account, and the answer stays as it was when it still says so', async () => {
    await saveHelpPage(kit, saving.id, { at: `${help.url}/reporting`, texts: [HELP_REPORT_TEXT] })
    await save('Something else.')
    const ai = quotingEither(HELP_REPORT_TEXT)
    const { judgement, addition, memory } = await answer(ai, { connected: false })
    expect(judgement.result).toBe('yes')
    expect(addition).toBeNull()
    expect(ai.asked).toHaveLength(1)
    await answer(quotingEither(HELP_REPORT_TEXT), { connected: false, memory })
    expect(help.requests().filter((path) => path === '/reporting')).toHaveLength(1)
    expect(opened).toEqual([])
  })

  it('that is public is opened with no page of the app open beside it', async () => {
    await saveHelpPage(kit, saving.id, { at: `${help.url}/reporting`, texts: [HELP_REPORT_TEXT] })
    await save('Something else.')
    const session = await pool.open(world.teen.id)
    await answer(quotingEither(HELP_REPORT_TEXT))
    expect(session.page.isClosed()).toBe(true)
  })

  it('that is public is saved again when its words are gone, and the item is judged once more without the old page', async () => {
    await saveHelpPage(kit, saving.id, { at: `${help.url}/reporting`, texts: [BEFORE] })
    await save('Something else.')
    const ai = quotingEither(HELP_REPORT_TEXT)
    const { judgement, addition } = await answer(ai)
    expect(ai.asked).toHaveLength(2)
    expect(JSON.stringify(ai.asked[1]?.pages)).not.toContain(BEFORE)
    expect(ai.asked[1]?.later?.gone).toHaveLength(1)
    expect((await judgement.store())?.quotes[0]).toMatchObject({ quoteText: HELP_REPORT_TEXT, verified: true })
    expect(addition).toBeNull()
    // Read twice before its words count as gone; the page saved now isn't opened again.
    expect(help.requests().filter((path) => path === '/reporting')).toHaveLength(2)
    expect(opened).toEqual([])
  })

  it('that is public is not taken for gone when it no longer loads', async () => {
    await saveHelpPage(kit, saving.id, { at: `${help.url}/no-such-page`, texts: [BEFORE] })
    await save('Something else.')
    const ai = quotingEither()
    const { judgement, addition } = await answer(ai)
    expect(ai.asked).toHaveLength(1)
    expect(judgement.result).toBe('yes')
    expect(addition).toMatch(/saved on/)
  })

  it('that a visitor gets instead, at the same address, is not taken for gone', async () => {
    await save(BEFORE)
    isSignedOut = true
    const ai = quotingEither()
    const { judgement, addition } = await answer(ai)
    expect(ai.asked).toHaveLength(1)
    expect(judgement.result).toBe('yes')
    expect(addition).toMatch(/saved on/)
  })

  it('that changed is said so when the money limit leaves no room to judge again', async () => {
    await save(BEFORE)
    const ai = quotingEither()
    const { judgement, addition } = await answer(ai, { cap: 500 })
    expect(ai.asked).toHaveLength(1)
    expect(judgement.result).toBe('yes')
    expect(judgement.verifiedAnswer).toBe(false)
    expect(addition).toMatch(/changed since/)
  })

  it('that shows a log-in form instead is not taken for gone', async () => {
    await save(BEFORE)
    world.social.setMode({ expireSessions: true })
    const ai = quotingEither()
    const { judgement, addition } = await answer(ai)
    expect(opened).toEqual(['/filters'])
    expect(ai.asked).toHaveLength(1)
    expect(judgement.result).toBe('yes')
    expect(addition).toMatch(/saved on/)
  })
})
