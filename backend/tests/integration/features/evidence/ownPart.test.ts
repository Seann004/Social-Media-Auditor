import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import type { OwnPart } from '../../../../src/features/evidence/auditData.js'
import { NotAssignedError, PartSubmittedError } from '../../../../src/features/assignments/access.js'
import { makeWorld, P1, seedResult, TEST_SERVER, USERS, type World } from '../../../../src/features/evidence/routesTestKit.js'
import { finishedSaving, savePages, saveSweep } from '../../../fixtures/savedScreens.js'
import { createMemoryRepoRepository } from '../../../../src/features/evidence/memoryRepoRepository.js'
import { startRepoRun } from '../../../../src/features/evidence/repoRunStart.js'

/** A divided project: the auditor has only item-1 of item-1 and item-2. */
const OWN: OwnPart = { itemIds: new Set(['item-1']), sharedItemIds: new Set(), submitted: false, seesWhole: false }
const WHOLE: OwnPart = { itemIds: null, sharedItemIds: new Set(), submitted: false, seesWhole: true }

let world: World
let own: OwnPart
const as = (user: keyof typeof USERS) => world.auth(USERS[user])
const post = (path: string, body: object = {}) => request(world.app).post(`/api/projects/${P1}/${path}`).set(as('auditor')).send(body)
const get = (path: string, user: keyof typeof USERS = 'auditor') => request(world.app).get(`/api/projects/${P1}/${path}`).set(as(user))

beforeEach(async () => {
  world = makeWorld()
  own = OWN
  world.audit.getOwnPart = async (_projectId, userId) => (userId === USERS.auditor.userId ? own : WHOLE)
})

async function connectedApp(): Promise<void> {
  await world.appRepo.saveAppSource(P1, { appUrl: 'https://example.com/start', loginDomains: [] }, null)
  const { id } = await world.appRepo.addTestAccount({ id: 'acc', projectId: P1, label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen', handles: [], untouched: false, passwordCiphertext: 'x', createdBy: null })
  const who = await world.appRepo.updateTestAccount(id, { connection: 'connected', connectionCheckedAt: '2026-12-26T08:00:00.000Z' })
  const run = await finishedSaving(world, { app: { appUrl: 'https://example.com/start' }, who: [who], project: P1 })
  await savePages(world, run.id, who, [{ at: '/settings/privacy' }])
  await saveSweep(world, run.id, who, ['Privacy'])
}

describe('an AI check by an auditor of a divided project', () => {
  it('of the whole checklist covers only their items, and is priced for those', async () => {
    await connectedApp()
    expect((await get('audit-offer')).body).toMatchObject({ items: 1 })
    const res = await post('audits')
    expect(res.status).toBe(202)
    expect(res.body.run.checkedItemIds).toEqual(['item-1'])
  })

  it('of what is left covers only what is left of theirs, also when the last audit was of someone else', async () => {
    await connectedApp()
    const last = await world.repo.createRun({ projectId: P1, startedBy: 'someone', scope: 'all', source: 'app', kind: 'audit', server: TEST_SERVER, checkedItemIds: ['item-2'] })
    await world.repo.updateRun(last.id, { status: 'partial', uncheckedItemIds: ['item-2'] })
    expect((await get('audit-offer')).body).toMatchObject({ unfinished: 1 })
    const res = await post('audits', { scope: 'unfinished' })
    expect(res.body.run.checkedItemIds).toEqual(['item-1'])
  })

  it('of pages covers only their items', async () => {
    await world.repo.saveSource(P1, ['https://example.com/'], null)
    const res = await post('evidence-runs')
    expect(res.status).toBe(202)
    expect(res.body.run.checkedItemIds).toEqual(['item-1'])
  })

  it('again, on the pages of an earlier check, covers only their items', async () => {
    const { run } = await seedResult(world.repo, P1)
    const res = await post(`evidence-runs/${run.id}/reassess`, { scope: 'all' })
    expect(res.status).toBe(202)
    expect(res.body.run.checkedItemIds).toEqual(['item-1'])
  })

  it('of chosen items is refused when one is not theirs', async () => {
    await connectedApp()
    const res = await post('app-runs', { itemIds: ['item-1', 'item-2'] })
    expect(res.status).toBe(403)
    expect(res.body.error).toBe('One of the picked items is not assigned to you any more.')
    expect(world.enqueued).toEqual([])
  })

  it('of chosen items in the code is refused when one is not theirs', async () => {
    const repoRepo = createMemoryRepoRepository()
    await repoRepo.saveRepoSource(P1, { repoUrl: 'https://github.com/acme/social', owner: 'acme', name: 'social', branch: null }, null)
    const deps = { repo: world.repo, repoRepo, audit: world.audit, queue: world.queue, server: TEST_SERVER, acquire: () => () => undefined }
    expect(await startRepoRun(deps, P1, USERS.auditor.userId, ['item-2'])).toMatchObject({ ok: false, status: 403, error: 'One of the picked items is not assigned to you any more.' })
    expect(await startRepoRun(deps, P1, USERS.auditor.userId, ['item-1'])).toMatchObject({ ok: true })
  })

  it.each([
    ['without items', { ...OWN, itemIds: new Set<string>() }, 'Nothing is assigned to you in this project.'],
    ['after submitting', { ...OWN, submitted: true }, 'You have submitted your part. Ask the head auditor to send it back.'],
  ])('is refused %s', async (_when, part, error) => {
    own = part
    await connectedApp()
    await world.repo.saveSource(P1, ['https://example.com/'], null)
    for (const res of [await post('audits'), await post('evidence-runs')]) {
      expect(res.status).toBe(409)
      expect(res.body.error).toBe(error)
    }
    expect((await get('audit-offer')).body).toMatchObject({ ready: false, reason: error })
  })

  it('covers everything in an undivided project', async () => {
    own = WHOLE
    await world.repo.saveSource(P1, ['https://example.com/'], null)
    expect((await post('evidence-runs')).body.run.checkedItemIds).toEqual([])
  })
})

describe('what the AI panel shows of decisions', () => {
  const decideAs = (suggestionId: string, itemId: string, userId: string | null, origin: 'card' | 'auto_match' | 'auto_fill' = 'card') =>
    world.repo.addDecision({ suggestionId, projectId: P1, itemId, userId, decision: 'accepted', finalResult: 'compliant', overrideReason: null, origin })
  const shown = async (user: keyof typeof USERS = 'auditor') => (await get('ai-suggestions', user)).body

  it("keeps another auditor's decision on a shared item away, and shows one's own, also when it is older", async () => {
    own = { ...OWN, sharedItemIds: new Set(['item-1']) }
    const { suggestion } = await seedResult(world.repo, P1)
    await decideAs(suggestion.id, 'item-1', USERS.auditor.userId)
    await decideAs(suggestion.id, 'item-1', 'someone')
    expect((await shown()).decisions.map((d: any) => d.userId)).toEqual([USERS.auditor.userId])
    expect((await shown('head')).decisions.map((d: any) => d.userId)).toEqual(['someone'])
    own = { ...own, seesWhole: true }
    expect((await shown()).decisions.map((d: any) => d.userId)).toEqual(['someone'])
  })

  it('keeps a match with an answer on a shared item away: it would tell what the other answered', async () => {
    const { suggestion } = await seedResult(world.repo, P1)
    await decideAs(suggestion.id, 'item-1', null, 'auto_match')
    expect((await shown()).decisions).toHaveLength(1)
    own = { ...OWN, sharedItemIds: new Set(['item-1']) }
    expect((await shown()).decisions).toEqual([])
  })

  it('shows only suggestions for own items', async () => {
    own = { ...OWN, itemIds: new Set(['item-2']) }
    const { suggestion } = await seedResult(world.repo, P1)
    await decideAs(suggestion.id, 'item-1', null, 'auto_fill')
    expect(await shown()).toMatchObject({ suggestions: [], decisions: [], filledItemIds: [] })
    expect((await shown('head')).suggestions).toHaveLength(1)
  })
})

describe('the items an audit left', () => {
  it('are named to an auditor only when they are theirs', async () => {
    const { run } = await seedResult(world.repo, P1)
    await world.repo.updateRun(run.id, { uncheckedItemIds: ['item-1', 'item-2'] })
    expect((await shownRun('auditor')).uncheckedItemIds).toEqual(['item-1'])
    expect((await shownRun('head')).uncheckedItemIds).toEqual(['item-1', 'item-2'])
  })
  const shownRun = async (user: 'auditor' | 'head') => (await get('ai-suggestions', user)).body.run
})

describe('using a suggestion', () => {
  it.each([[new NotAssignedError(), 403], [new PartSubmittedError(), 409]])('tells why it is refused: %s', async (error, status) => {
    const { suggestion } = await seedResult(world.repo, P1)
    world.audit.applyAnswer = () => Promise.reject(error)
    const res = await request(world.app).post(`/api/suggestions/${suggestion.id}/decision`).set(as('auditor')).send({ decision: 'accepted', origin: 'card' })
    expect(res.status).toBe(status)
    expect(res.body.error).toBe(error.message)
    expect(await world.repo.listDecisions(P1)).toEqual([])
  })
})
