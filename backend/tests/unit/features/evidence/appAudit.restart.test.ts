import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { auditStateOf, type AuditState } from '../../../../src/features/evidence/appAuditPlan.js'
import type { AssessedItem } from '../../../../src/features/evidence/assess.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import { ACTIVITY, createAuditWorld, FAMILY, HEAD, LIMIT, lookAt, NOT_SHOWN, patchOf, POSTS, PROOF, STARTER, WORDS, type AuditWorld, type AuditWorldOptions, type Call } from '../../../fixtures/auditWorld.js'
import { on, openPath } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** An audit whose server stops in the middle of it: the server goes on with it when it is back, and nothing is done or paid for twice. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 8 })

let w: AuditWorld
const begin = async (options?: AuditWorldOptions): Promise<AuditWorld> => {
  w = await createAuditWorld(options)
  return w
}

afterEach(async () => {
  resetLiveRuns()
  await w.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

/** The nth call that fits. */
function nth(n: number, fits: (call: Call) => boolean): (call: Call) => boolean {
  let seen = 0
  return (call) => {
    if (!fits(call)) return false
    seen += 1
    return seen === n
  }
}
const isJudging = ({ name }: Call): boolean => name === 'askMap'
const isStepFor = (itemId: string) => ({ name, args }: Call): boolean => name === 'addStep' && (args[0] as { itemId: string }).itemId === itemId
const isAnswerTo = (itemId: string) => ({ name, args }: Call): boolean => name === 'addSuggestion' && (args[0] as { itemId: string }).itemId === itemId
/** The first change of the run that is written after such a call. */
function firstUpdateAfter(fits: (call: Call) => boolean): (call: Call) => boolean {
  let isAfter = false
  return (call) => {
    if (isAfter && patchOf(call) !== null) return true
    isAfter ||= fits(call)
    return false
  }
}
const isEnding = (call: Call): boolean => ((patchOf(call)?.jobState ?? {}) as Partial<AuditState>).ending != null

const itemIdsOf = async (run: { id: string }): Promise<string[]> => (await w.kit.repo.listSuggestions(run.id)).map((s) => s.itemId)
const toldOnce = (): void => expect(w.notices().map((n) => n.to)).toEqual([HEAD, STARTER])

/** What the stand-in AI answers to an item, one after another; the last one stays. */
function judgingInTurn(answers: Record<string, Partial<AssessedItem>[]>): void {
  const before = w.kit.judge.current
  let asked: Record<string, number> = {}
  w.kit.judge.current = (input) => {
    const given = before(input)
    const id = input.items[0].id
    const own = answers[id]
    if (own === undefined) return given
    const time = asked[id] ?? 0
    asked = { ...asked, [id]: time + 1 }
    const over = own[Math.min(time, own.length - 1)]
    const [shown] = input.passages.filter((p) => p.text.includes(PROOF.posts.text))
    const quotes = over.suggestedResult === null || shown === undefined ? [] : [{ passageId: shown.id, text: PROOF.posts.text }]
    return { ...given, results: given.results.map((r) => ({ ...r, ...over, quotes })) }
  }
}
const PARTLY: Partial<AssessedItem> = { suggestedResult: 'partially', reason: 'A part of it shows.' }
const NOT_FOUND: Partial<AssessedItem> = { suggestedResult: null, reason: NOT_SHOWN }

describe('an audit whose server stops', () => {
  it('goes on with the next item, and pays for none twice', async () => {
    await begin({ items: [POSTS, ACTIVITY, WORDS] })
    const run = await w.newAudit()
    const cut = await w.turn(run, { diesAt: nth(3, isJudging) })
    expect(cut).toMatchObject({ status: 'assessing', finishedAt: null, categoriesDone: 2 })
    expect(await itemIdsOf(run)).toEqual(['posts', 'activity'])

    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'completed', error: null, categoriesDone: 3, startedAt: cut.startedAt, tokensUsed: w.tokensSpent() })
    expect(w.judgedItems()).toEqual(['posts', 'activity', 'words'])
    expect(await itemIdsOf(run)).toEqual(['posts', 'activity', 'words'])
    expect(auditStateOf(done)).toMatchObject({ proven: ['posts', 'activity', 'words'], sittings: 2 })
    toldOnce()
  })

  it('makes a visit once more that was cut off', async () => {
    const { kit } = await begin({ items: [FAMILY], saved: [POSTS] })
    const run = await w.newAudit()
    const cut = await w.turn(run, { diesAt: nth(2, isStepFor('family')) })
    expect(auditStateOf(cut)).toMatchObject({ visits: { family: 1 }, cutOff: 1 })
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'completed', uncheckedItemIds: [] })
    expect(await w.visits(run)).toEqual(['family', 'family'])
    expect(await w.answers(run)).toEqual({ family: 'yes' })
    expect(auditStateOf(done)).toMatchObject({ visits: { family: 2 }, cutOff: 0 })
    // What it had spent before it was cut off counts too, but for the one step that was never recorded.
    expect(w.tokensSpent() - done.tokensUsed).toBe(kit.stepTokens.current)
  })

  it('makes it no third time, but says so', async () => {
    await begin({ items: [FAMILY, LIMIT], saved: [POSTS] })
    const run = await w.newAudit()
    await w.turn(run, { diesAt: nth(2, isStepFor('family')) })
    await w.backAgain(run, { diesAt: nth(2, isStepFor('family')) })
    const done = await w.finish(run)
    expect(await w.visits(run)).toEqual(['family', 'family', 'limit'])
    expect(done).toMatchObject({ status: 'partial', error: '1 item could not be checked.', uncheckedItemIds: ['family'] })
    expect((await w.suggestionOf(run, 'family'))?.reason).toBe(`${NOT_SHOWN} Two visits to look for this were cut off.`)
    expect((await w.suggestionOf(run, 'limit'))?.suggestedResult).toBe('yes')
  })

  it('puts a setting back first that a visit had changed', async () => {
    const { kit } = await begin({ items: [FAMILY], saved: [POSTS] })
    let isBack: boolean | null = null
    const [first, ...rest] = lookAt('/family')
    kit.scripts.family = [
      { type: 'switch_account', account: 'Teen 15' },
      openPath('/settings'),
      on('switch', 'Private account', 'toggle'),
      openPath('/family'),
      (p) => {
        isBack = w.isAccountAsBefore()
        return typeof first === 'function' ? first(p) : first
      },
      ...rest,
    ]
    const run = await w.newAudit()
    await w.turn(run, { diesAt: nth(4, isStepFor('family')) })
    expect(w.isAccountAsBefore()).toBe(false)
    const done = await w.finish(run)
    expect(isBack).toBe(true)
    expect(w.isAccountAsBefore()).toBe(true)
    expect(done).toMatchObject({ status: 'completed', error: null })
    expect(kit.prompts.at(-1)?.leftChanged).toEqual([])
  })

  it.each([
    ['opens the app no more when that takes the server down too', 2],
    ['counts none of that when it went well', 0],
  ])('%s', async (_what, deaths) => {
    const { kit } = await begin({ items: [FAMILY], saved: [POSTS] })
    kit.scripts.family = [{ type: 'switch_account', account: 'Teen 15' }, openPath('/settings'), on('switch', 'Private account', 'toggle'), ...lookAt('/family')]
    const run = await w.newAudit()
    await w.turn(run, { diesAt: nth(4, isStepFor('family')) })
    const isOpening = ({ name }: Call): boolean => name === 'getSavedSignIn'
    for (let i = 0; i < deaths; i += 1) await w.backAgain(run, { diesAt: isOpening })

    let opened = 0
    const isSecondVisit = (call: Call): boolean => ((patchOf(call)?.jobState ?? {}) as Partial<AuditState>).visits?.family === 2
    const after = await w.backAgain(run, {
      diesAt: (call) => {
        if (isOpening(call)) opened += 1
        return isSecondVisit(call)
      },
    })
    if (deaths === 0) {
      expect(w.isAccountAsBefore()).toBe(true)
      expect(auditStateOf(after)).toMatchObject({ visits: { family: 1 }, cutOff: 1 })
      return
    }
    expect(opened).toBe(0)
    expect(w.isAccountAsBefore()).toBe(false)
    expect(after).toMatchObject({ status: 'partial', uncheckedItemIds: ['family'] })
    expect(after.error).toMatch(/^1 item could not be checked\. The server stopped several times while the app was open\. .*Private account.* couldn't be put back\.$/)
    expect((await w.suggestionOf(run, 'family'))?.reason).toBe(`${NOT_SHOWN} The server stopped several times while the app was open, so this wasn't looked for.`)
  })

  it('judges an item again whose answer was stored without its quotes', async () => {
    const { kit } = await begin({ items: [POSTS, WORDS] })
    const run = await w.newAudit()
    await w.turn(run, { diesAt: firstUpdateAfter(isAnswerTo('posts')) })
    // As the database is left when the server stops between the two: the answer without a quote, and nothing that says one is missing.
    const [stored] = await kit.repo.listSuggestions(run.id)
    const { id, quotes: _quotes, ...row } = stored
    await kit.repo.removeSuggestion(id)
    await kit.repo.addSuggestion({ ...row, quotes: [] })
    const done = await w.finish(run)
    expect(w.judgedItems()).toEqual(['posts', 'posts', 'words'])
    expect((await kit.repo.listSuggestions(run.id)).map((s) => [s.itemId, s.quotes.length])).toEqual([['posts', 1], ['words', 1]])
    expect(auditStateOf(done).proven).toEqual(['posts', 'words'])
  })

  it('asks nothing again about an item whose answer was stored, but leaves it to an auditor', async () => {
    await begin({ items: [POSTS, WORDS] })
    const run = await w.newAudit()
    await w.turn(run, { diesAt: firstUpdateAfter(isAnswerTo('posts')) })
    const done = await w.finish(run)
    expect(w.judgedItems()).toEqual(['posts', 'words'])
    expect(await w.answers(run)).toEqual({ posts: 'yes', words: 'yes' })
    expect(done).toMatchObject({ status: 'completed', categoriesDone: 2 })
    expect(auditStateOf(done)).toMatchObject({ proven: ['words'], answered: 2 })
  })

  it.each([
    ['just before its end', isEnding],
    ['at its last write, after people were told', (call: Call): boolean => typeof patchOf(call)?.finishedAt === 'string'],
  ])('ends as it would have when that happens %s', async (_when, diesAt) => {
    await begin({ items: [POSTS, FAMILY], connected: [] })
    const run = await w.newAudit()
    const cut = await w.turn(run, { diesAt })
    expect(cut.finishedAt).toBeNull()
    const asked = w.judgedItems().length
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'partial', error: '1 item could not be checked. No test account is connected.', uncheckedItemIds: ['family'], categoriesDone: 2 })
    expect(w.judgedItems()).toHaveLength(asked)
    expect(await itemIdsOf(run)).toEqual(['posts', 'family'])
    toldOnce()
  })

  it.each([
    ['right after its answer was stored', firstUpdateAfter(isAnswerTo('family'))],
    ['right before that', isAnswerTo('family')],
  ])('still lists an item that nobody could look for when that happens %s', async (_when, diesAt) => {
    await begin({ items: [POSTS, FAMILY], connected: [] })
    const run = await w.newAudit()
    const cut = await w.turn(run, { diesAt })
    expect(cut.finishedAt).toBeNull()
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'partial', error: '1 item could not be checked. No test account is connected.', uncheckedItemIds: ['family'], categoriesDone: 2 })
    expect(await itemIdsOf(run)).toEqual(['posts', 'family'])
    expect((await w.suggestionOf(run, 'family'))?.reason).toBe(`${NOT_SHOWN} No test account was connected, so this wasn't looked for in the app.`)
    toldOnce()
  })

  it('answers those that are the same requirement at its end when the server stopped before their copies', async () => {
    const { kit } = await begin({ items: [POSTS, WORDS], saved: [POSTS] })
    kit.audit.listDuplicateGroups = async () => [['posts', 'words']]
    const run = await w.newAudit()
    await w.turn(run, { diesAt: isAnswerTo('words') })
    expect(await itemIdsOf(run)).toEqual(['posts'])
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'completed', error: null, uncheckedItemIds: [], categoriesDone: 2 })
    expect(await itemIdsOf(run)).toEqual(['posts', 'words'])
    expect(auditStateOf(done).answered).toBe(2)
  })

  it('still lists what it had not checked when that happens while it copies the earlier answers', async () => {
    const { kit } = await begin({ items: [POSTS, ACTIVITY, WORDS], connected: [] })
    await w.earlierRun({ activity: 'no', words: 'no' })
    const judge = kit.judge.current
    kit.judge.current = (input) => {
      if (input.items[0].id !== 'posts') throw new Error('the AI answered with nonsense')
      return judge(input)
    }
    const run = await w.newAudit()
    const cut = await w.turn(run, { diesAt: isAnswerTo('words') })
    expect(await itemIdsOf(cut)).toEqual(['posts', 'activity'])
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'partial', error: '2 items could not be checked.', uncheckedItemIds: ['activity', 'words'] })
    expect(await w.answers(run)).toEqual({ posts: 'yes', activity: 'no', words: 'no' })
    expect(auditStateOf(done).answered).toBe(1)
    toldOnce()
  })

  it('says at its end that it was stopped, although the server stopped too', async () => {
    const { kit } = await begin({ items: [POSTS, WORDS], connected: [] })
    const run = await w.newAudit()
    await kit.repo.updateRun(run.id, { stopRequestedAt: new Date().toISOString(), stopRequestedBy: HEAD })
    await w.turn(run, { diesAt: (call) => typeof patchOf(call)?.finishedAt === 'string' })
    expect(await w.finish(run)).toMatchObject({ status: 'partial', error: 'Stopped; 2 items not checked.' })
    expect(w.notices().map((n) => n.to)).toEqual([STARTER])
  })

  it('reads an item once more only when its first answer is needed', async () => {
    await begin({ items: [FAMILY, LIMIT], saved: [POSTS] })
    judgingInTurn({ family: [PARTLY, NOT_FOUND, PARTLY], limit: [NOT_FOUND] })
    const run = await w.newAudit()
    const cut = await w.turn(run, { diesAt: nth(1, isStepFor('family')) })
    expect(auditStateOf(cut)).toMatchObject({ waiting: ['family', 'limit'], unsure: ['family'] })
    await w.finish(run)
    // After the visits, which found nothing: the first answer to one of them is asked for again, for the other there was none.
    expect(w.judgedItems()).toEqual(['family', 'limit', 'family', 'family', 'limit'])
    expect(await w.answers(run)).toEqual({ family: 'partially', limit: null })
  })

  it('goes on by itself after the database was away for a while', async () => {
    const { kit } = await begin({ items: [POSTS, WORDS] })
    const update = kit.repo.updateRun.bind(kit.repo)
    let failures = 0
    vi.spyOn(kit.repo, 'updateRun').mockImplementation(async (id, patch) => {
      // Longer than a write is tried again, and then it answers again.
      if (w.judgedItems().length === 1 && failures < 4) {
        failures += 1
        throw new Error('fetch failed')
      }
      return update(id, patch)
    })
    const run = await w.newAudit()
    const left = await w.turn(run)
    expect(failures).toBe(4)
    expect(left).toMatchObject({ status: 'assessing', finishedAt: null })
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'completed', error: null })
    expect(w.judgedItems()).toEqual(['posts', 'words'])
    toldOnce()
  })
})
