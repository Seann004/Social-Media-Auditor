import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AssessedItem } from '../../../../src/features/evidence/assess.js'
import { auditStateOf } from '../../../../src/features/evidence/appAuditPlan.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import { ACTIVITY, createAuditWorld, FAMILY, HEAD, POSTS, WORDS, type AuditWorld, type AuditWorldOptions, type Call } from '../../../fixtures/auditWorld.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { createRepoRunKit } from '../../../fixtures/repoRunWorld.js'
import { createWorld, PROJECT } from '../../../fixtures/runnerWorld.js'

/** An audit of a whole checklist fills in what it can prove. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 8 })

let w: AuditWorld
const begin = async (options?: AuditWorldOptions): Promise<AuditWorld> => {
  w = await createAuditWorld(options)
  return w
}

afterEach(async () => {
  resetLiveRuns()
  await w?.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

function judging(itemId: string, over: Partial<AssessedItem>): void {
  const before = w.kit.judge.current
  w.kit.judge.current = (input) => {
    const given = before(input)
    return input.items[0].id === itemId ? { ...given, results: given.results.map((r) => ({ ...r, ...over })) } : given
  }
}
const held = () => w.book.rows.map((r) => [r.itemId, r.userId, r.result])
const marks = async () => (await w.kit.repo.listDecisions(PROJECT_ID)).map((d) => [d.itemId, d.origin])
const isCall = (on: Call['on'], name: string) => (call: Call): boolean => call.on === on && call.name === name

describe('an audit fills in the answers it can prove', () => {
  it('under the head auditor, with the reason and a picture, and says how many', async () => {
    await begin({ items: [POSTS, WORDS] })
    const run = await w.newAudit()
    const done = await w.finish(run)
    expect(held()).toEqual([['posts', HEAD, 'compliant'], ['words', HEAD, 'compliant']])
    expect(w.book.rows[0]).toMatchObject({ guidelineId: POSTS.guidelineId, findings: 'The app says so for posts.', images: [{ name: expect.stringContaining('AI evidence') }] })
    expect(await marks()).toEqual([['posts', 'auto_fill'], ['words', 'auto_fill']])
    expect(auditStateOf(done).filled).toBe(2)
    expect(w.notices()[0].body).toContain('2')
  })

  it('right after each item, not only at the end', async () => {
    await begin({ items: [POSTS, WORDS] })
    let whenSecond: unknown[] = []
    const before = w.kit.judge.current
    w.kit.judge.current = (input) => {
      if (input.items[0].id === 'words') whenSecond = held()
      return before(input)
    }
    await w.finish(await w.newAudit())
    expect(whenSecond).toEqual([['posts', HEAD, 'compliant']])
  })

  it('also of an item that it had to look for in the app', async () => {
    await begin({ items: [FAMILY], saved: [POSTS] })
    await w.finish(await w.newAudit())
    expect(held()).toEqual([['family', HEAD, 'compliant']])
  })

  it('and of those that are the same requirement, each with its own mark', async () => {
    await begin({ items: [POSTS, ACTIVITY, WORDS] })
    w.kit.audit.listDuplicateGroups = async () => [['posts', 'words']]
    await w.finish(await w.newAudit())
    expect(held().map(([id]) => id).sort()).toEqual(['activity', 'posts', 'words'])
    expect((await marks()).map(([id]) => id).sort()).toEqual(['activity', 'posts', 'words'])
  })

  it('but not one with a review mark, or a part of it', async () => {
    await begin({ items: [POSTS, ACTIVITY, WORDS] })
    judging('posts', { confidence: 'low' })
    judging('activity', { suggestedResult: 'partially' })
    const run = await w.newAudit()
    const done = await w.finish(run)
    expect(held()).toEqual([['words', HEAD, 'compliant']])
    expect(await w.answers(run)).toMatchObject({ posts: 'yes', activity: 'partially' })
    expect(auditStateOf(done).filled).toBe(1)
  })

  it('never where a person answered before or during the audit', async () => {
    await begin({ items: [POSTS, ACTIVITY, WORDS] })
    w.book.personAnswers('posts', 'non_compliant')
    const before = w.kit.judge.current
    w.kit.judge.current = (input) => {
      if (input.items[0].id === 'words') w.book.personAnswers('words', 'partially')
      return before(input)
    }
    await w.finish(await w.newAudit())
    expect(held()).toEqual([['posts', 'u-aud', 'non_compliant'], ['words', 'u-aud', 'partially'], ['activity', HEAD, 'compliant']].sort((a, b) => ['posts', 'activity', 'words'].indexOf(a[0]) - ['posts', 'activity', 'words'].indexOf(b[0])))
    expect(await marks()).toEqual([['activity', 'auto_fill']])
  })

  it('takes its own earlier answer back when it now finds another one that it can’t prove', async () => {
    await begin({ items: [POSTS, WORDS] })
    await w.finish(await w.newAudit())
    judging('posts', { suggestedResult: 'no', confidence: 'low' })
    const second = await w.newAudit()
    await w.finish(second)
    expect(held()).toEqual([['words', HEAD, 'compliant']])
    expect(await w.answers(second)).toEqual({ posts: 'no', words: 'yes' })
  })
})

describe('an audit whose server stops while it fills in', () => {
  it.each([
    ['between the mark and the answer', isCall('audit', 'fillAnswer')],
    ['before the mark', isCall('repo', 'addDecision')],
  ])('%s: the next turn writes the answer, once', async (_when, diesAt) => {
    await begin({ items: [POSTS, WORDS] })
    const run = await w.newAudit()
    await w.turn(run, { diesAt })
    expect(held()).toEqual([])
    let whenSecond: unknown[] = []
    const before = w.kit.judge.current
    w.kit.judge.current = (input) => {
      if (input.items[0].id === 'words') whenSecond = held()
      return before(input)
    }
    const done = await w.finish(run)
    expect(whenSecond).toEqual([['posts', HEAD, 'compliant']])
    expect(held()).toEqual([['posts', HEAD, 'compliant'], ['words', HEAD, 'compliant']])
    expect((await marks()).filter(([id]) => id === 'posts')).toHaveLength(1)
    expect(auditStateOf(done).filled).toBe(2)
  })

  it('also when it replaces an earlier one', async () => {
    await begin({ items: [POSTS] })
    await w.finish(await w.newAudit())
    judging('posts', { suggestedResult: 'no' })
    const run = await w.newAudit()
    await w.turn(run, { diesAt: isCall('audit', 'fillAnswer') })
    expect(held()).toEqual([['posts', HEAD, 'compliant']])
    await w.finish(run)
    expect(held()).toEqual([['posts', HEAD, 'non_compliant']])
    expect(await marks()).toHaveLength(2)
  })

  it('before a proven answer was given to an item that is the same requirement', async () => {
    await begin({ items: [POSTS, WORDS] })
    w.kit.audit.listDuplicateGroups = async () => [['posts', 'words']]
    const run = await w.newAudit()
    const isCopy = ({ name, args }: Call): boolean => name === 'addSuggestion' && (args[0] as { itemId: string }).itemId === 'words'
    // The copy fails, so the audit goes on without it and its end makes it.
    const real = w.kit.repo.addSuggestion
    let failed = false
    w.kit.repo.addSuggestion = async (input) => {
      if (!failed && isCopy({ on: 'repo', name: 'addSuggestion', args: [input] })) {
        failed = true
        throw new Error('database unavailable')
      }
      return real(input)
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const done = await w.finish(run)
    expect(held().map(([id]) => id)).toEqual(['posts', 'words'])
    expect(auditStateOf(done).filled).toBe(2)
  })

  it('an answer that couldn’t be written is written at the end', async () => {
    await begin({ items: [POSTS] })
    const real = w.kit.audit.fillAnswer
    let tries = 0
    w.kit.audit.fillAnswer = async (input) => {
      tries += 1
      if (tries === 1) throw new Error('database unavailable')
      return real(input)
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const done = await w.finish(await w.newAudit())
    expect(held()).toEqual([['posts', HEAD, 'compliant']])
    expect(auditStateOf(done).filled).toBe(1)
  })

  it.each([
    ['the auditor keeps an answer', () => { w.book.rows = w.book.rows.map((r) => (r.itemId === 'posts' ? { ...r, userId: 'u-aud' } : r)) }],
    ['the answers are submitted', () => { w.submission.current = 'pending_review' }],
  ])('counts those it had filled in when %s meanwhile', async (_name, happen) => {
    await begin({ items: [POSTS, WORDS] })
    const before = w.kit.judge.current
    w.kit.judge.current = (input) => {
      if (input.items[0].id === 'words') happen()
      return before(input)
    }
    const done = await w.finish(await w.newAudit())
    expect(auditStateOf(done).filled).toBe(w.submission.current === 'pending_review' ? 1 : 2)
  })

  it('fills in nothing once the audit is submitted', async () => {
    await begin({ items: [POSTS, WORDS] })
    const run = await w.newAudit()
    await w.turn(run, { diesAt: isCall('repo', 'addDecision') })
    w.submission.current = 'pending_review'
    await w.finish(run)
    expect(held()).toEqual([])
    expect(await marks()).toEqual([])
  })
})

describe('other runs only suggest', () => {
  const nothingFilled = async (decisions: Promise<{ origin: string }[]>, fill: ReturnType<typeof vi.fn>) => {
    expect((await decisions).filter((d) => d.origin === 'auto_fill')).toEqual([])
    expect(fill).not.toHaveBeenCalled()
  }

  it('a check of picked items in the app', async () => {
    await begin({ items: [FAMILY] })
    const fill = vi.fn(async () => true)
    w.kit.audit.fillAnswer = fill
    const run = await w.newAudit({ kind: 'check' })
    await w.turn(run)
    expect(await w.answers(run)).toEqual({ family: 'yes' })
    await nothingFilled(w.kit.repo.listDecisions(PROJECT_ID), fill)
  })

  it('a check of public pages', async () => {
    const world = await createWorld()
    const fill = vi.fn(async () => true)
    world.audit.fillAnswer = fill
    const run = await world.run()
    expect((await world.suggestions(run.id)).some((s) => s.suggestedResult === 'yes')).toBe(true)
    await nothingFilled(world.repo.listDecisions(PROJECT), fill)
  })

  it('a check of the code', async () => {
    const kit = await createRepoRunKit()
    const fill = vi.fn(async () => true)
    kit.audit.fillAnswer = fill
    const run = await kit.run()
    expect((await kit.suggestions(run.id)).some((s) => s.suggestedResult === 'yes')).toBe(true)
    await nothingFilled(kit.repo.listDecisions(PROJECT), fill)
  })
})
