import { describe, expect, it } from 'vitest'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { RunPatch } from '../../../../src/features/evidence/repository.js'
import { toRunView } from '../../../../src/features/evidence/views.js'

/** What the website is told about an audit: until when it waits, and whether it is stopping. */
const TOMORROW = '2026-12-28T01:10:00.000Z'
const ASKED = '2026-12-27T01:10:00.000Z'

async function viewOf(patch: RunPatch) {
  const repo = createMemoryRepository()
  const run = await repo.createRun({ projectId: 'p1', startedBy: 'u1', scope: 'all', source: 'app', kind: 'audit', checkedItemIds: ['i1'] })
  return toRunView(await repo.updateRun(run.id, patch)).audit
}

describe('the view of an audit', () => {
  it.each([
    ['waits for the next day', { resumeAfter: TOMORROW }, TOMORROW],
    ['is at work again', { status: 'assessing', resumeAfter: TOMORROW }, null],
    ['has ended', { status: 'partial', resumeAfter: TOMORROW }, null],
  ] as const)('says when it goes on only while it waits: it %s', async (_name, patch, continuesAt) => {
    expect((await viewOf(patch))?.continuesAt).toBe(continuesAt)
  })

  it.each([
    ['nobody asked', {}, false],
    ['somebody asked and it is still at work', { status: 'assessing', stopRequestedAt: ASKED }, true],
    ['somebody asked and it has ended', { status: 'partial', stopRequestedAt: ASKED, finishedAt: ASKED }, false],
  ] as const)('is stopping only until it has ended: %s', async (_name, patch, stopping) => {
    expect((await viewOf(patch))?.stopping).toBe(stopping)
  })
})
