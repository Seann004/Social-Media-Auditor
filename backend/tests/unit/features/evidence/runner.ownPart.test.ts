import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssessInput } from '../../../../src/features/evidence/assess.js'
import { createWorld, PROJECT, quoteFirstPassage, THREE_CATEGORIES, type World } from '../../../fixtures/runnerWorld.js'
import { runEvidenceJob } from '../../../../src/features/evidence/runner.js'

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined))
afterEach(() => vi.restoreAllMocks())

let world: World
const as = (reason: string) => async (input: AssessInput) => {
  const out = quoteFirstPassage(input)
  return { ...out, results: out.results.map((r) => ({ ...r, reason })) }
}
const reasonsOf = async (runId: string) => Object.fromEntries((await world.suggestions(runId)).map((s) => [s.itemId, s.reason]))

async function check(checkedItemIds: string[], capturedInRunId?: string) {
  const run = await world.repo.createRun({ projectId: PROJECT, startedBy: 'u2', scope: 'all', server: 'local:test', checkedItemIds, ...(capturedInRunId ? { capturedInRunId } : {}) })
  await runEvidenceJob(run.id, world.deps)
  return (await world.repo.getRun(run.id))!
}

describe('a page check of some of the items', () => {
  it('asks the AI about those only, and keeps what was suggested for the others', async () => {
    world = await createWorld({ items: THREE_CATEGORIES, assess: as('first') })
    await world.run()
    world.calls.assess.length = 0
    world.deps.assessBatch = async (input) => {
      world.calls.assess.push(input)
      return as('second')(input)
    }
    const run = await check(['i1', 'i3'])
    expect(world.calls.assess.flatMap((c) => c.items.map((i) => i.id)).sort()).toEqual(['i1', 'i3'])
    expect(run).toMatchObject({ status: 'completed', unassessedCategories: [], categoriesTotal: 2 })
    expect(await reasonsOf(run.id)).toEqual({ i1: 'second', i2: 'first', i3: 'second', i4: 'first' })
  })

  it('does the same when it judges earlier pages again', async () => {
    world = await createWorld({ items: THREE_CATEGORIES, assess: as('first') })
    const first = await world.run()
    world.deps.assessBatch = as('second')
    const run = await check(['i2'], first.id)
    expect(await reasonsOf(run.id)).toEqual({ i1: 'first', i2: 'second', i3: 'first', i4: 'first' })
  })
})
