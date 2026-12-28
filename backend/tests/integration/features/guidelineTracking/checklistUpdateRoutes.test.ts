import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateRow } from '../../../../src/features/checklistUpdate/repository.js'
import type { ChecklistVersions } from '../../../../src/features/guidelineTracking/checklistVersions.js'
import type { VersionItem } from '../../../../src/features/guidelineTracking/checklistVersionRepository.js'
import { WholeDocumentError } from '../../../../src/features/generator/failure.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'
import { createMemoryChecklistUpdates } from '../../../helpers/memoryChecklistUpdates.js'
import { createMemoryChecklistVersions, type MemoryChecklistVersions } from '../../../helpers/memoryChecklistVersions.js'
import { createMemoryTracking } from '../../../helpers/memoryTracking.js'
import { question } from '../../../helpers/updateDocs.js'

vi.hoisted(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123456' })
const { signToken } = await import('../../../../src/middleware/auth.js')
const { createTracker } = await import('../../../../src/features/guidelineTracking/tracker.js')
const { createTrackingRouter } = await import('../../../../src/features/guidelineTracking/routes.js')
const { createChecklistVersions } = await import('../../../../src/features/guidelineTracking/checklistVersions.js')
const { createUpdateJobs } = await import('../../../../src/features/checklistUpdate/jobs.js')

/** The update job over HTTP. The database, the documents and Claude are pretend; nothing is paid for. */
const G = '11111111-1111-4111-8111-111111111111'
const base = `/api/guidelines/${G}`
type Role = 'admin' | 'head_auditor'
const bearer = (role: Role) => `Bearer ${signToken({ userId: `${role}-1`, userName: role, role })}`
const LINES = ['1.1 Services must verify the age of each user before joining.', '1.2 Services must keep a record of every report for a year.', '1.3 Services must tell a child what happened with a report.']
const pdf = (...lines: string[]) => buildPdf([textPage(lines.flatMap((l) => [l, '']))])
const A = question('a', 'Is age verified?', LINES[0].slice(4), { reference: '1.1' })
const B = question('b', 'Are records kept?', LINES[1].slice(4), { reference: '1.2' })
const evidence = [{ id: 0, before: 'old', after: 'new', pageBefore: 1, pageAfter: 1 }]
const A2: VersionItem = { ...A, itemDescription: 'Is age verified twice?' }
const NEW = question('n', 'Is there a report button?', 'x')

let app: express.Express
let memory: MemoryChecklistVersions
let updates: ReturnType<typeof createMemoryChecklistUpdates>
let versions: ChecklistVersions
let jobs: ReturnType<typeof createUpdateJobs>
let pdfIds: string[]
let key: string
let now: Date
let runs: { finish: (outcome?: keyof typeof OUTCOMES) => Promise<void>; fail: (err: Error) => Promise<void>; input: { items: readonly VersionItem[] } }[]

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const result = (questions: object[]) => ({ questions, outcomes: [], costUsd: 0.6, inputTokens: 1, outputTokens: 1 }) as never
const OUTCOMES = {
  full: { draft: { items: [A2, B, NEW], categories: ['Safety'] }, result: result([
    { itemId: 'a', kind: 'changed', was: A, now: A2, reason: 'Twice now.', changes: evidence, decision: 'applied' },
    { itemId: 'b', kind: 'remove', was: B, now: null, reason: 'Gone.', changes: evidence, decision: 'waiting' },
    { itemId: 'n', kind: 'new', was: null, now: NEW, reason: 'New rule.', changes: evidence, decision: 'applied' },
  ]) },
  removal: { draft: { items: [A, B], categories: ['Safety'] }, result: result([{ itemId: 'b', kind: 'remove', was: B, now: null, reason: 'Gone.', changes: evidence, decision: 'waiting' }]) },
  unjudged: { draft: { items: [A, B], categories: ['Safety'] }, result: { ...(result([]) as object), outcomes: [{ change: evidence[0], outcome: 'not_judged', reason: 'No answer.', itemIds: [] }] } },
  nothing: { draft: { items: [A, B], categories: ['Safety'] }, result: result([]) },
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  now = new Date('2026-12-28T10:00:00Z')
  key = 'sk-test'
  runs = []
  const clock = () => now
  const tracking = createMemoryTracking({ [G]: 'Code' })
  memory = createMemoryChecklistVersions()
  memory.live.set(G, [A, B])
  memory.liveCategories.set(G, ['Safety'])
  updates = createMemoryChecklistUpdates()
  const tracker = createTracker({
    repo: tracking.repo, files: tracking.files, now: clock, pdfGuard: { assertPdfFree: (id) => jobs.assertPdfFree(id) },
    web: { open: async () => { throw new Error('not used') }, printPage: async () => { throw new Error('not used') } },
  })
  versions = createChecklistVersions({ repo: memory.repo, tracking: tracking.repo, guard: { assertEditable: (g, what) => jobs.assertEditable(g, what) } })
  const pretend = (input: { items: readonly VersionItem[] }) => new Promise<never>((resolve, reject) => {
    runs.push({ input, finish: async (o = 'full') => { resolve(OUTCOMES[o] as never); await settle() }, fail: async (err) => { reject(err); await settle() } })
  })
  jobs = createUpdateJobs({
    repo: updates.repo, versions, listPdfs: tracking.repo.listVersions, textOf: tracker.textOf, apiKey: () => key, now: clock,
    wait: async () => {}, update: pretend, create: (input) => pretend({ ...input, items: [] }),
  })
  app = express()
  app.use(express.json())
  app.use('/api', createTrackingRouter(tracker, versions, jobs))
  for (const bytes of [pdf(...LINES), pdf(LINES[0].replace('before', 'twice before'), LINES[1], LINES[2])]) await tracker.upload(G, { bytes, fileName: 'code.pdf', label: null, anyway: true }, 'admin-1')
  pdfIds = (await tracker.state(G)).versions.map((v) => v.id).reverse()
  await versions.list(G)
})
afterEach(() => { jobs.stopAll(); vi.restoreAllMocks() })

const send = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object, role: Role = 'admin') => {
  const call = request(app)[method](`${base}${path}`).set('Authorization', bearer(role))
  return body ? call.send(body) : call
}
const start = (body: object = {}) => send('post', '/checklist-update', { kind: 'update', toVersionId: pdfIds[1], ...body })
const latest = async (role: Role = 'admin') => (await send('get', '/checklist-update', undefined, role)).body.update
const toReview = async (outcome: 'full' | 'removal' = 'full') => { await start(); await settle(); await runs[0].finish(outcome) }
const texts = async () => (await versions.draft(G)).items.map((i) => i.itemDescription)
const saved = async () => (await versions.list(G)).versions.map((v) => v.number)

describe('a checklist made in the Generator', () => {
  const uploadThird = (query = '') => request(app).post(`${base}/versions?fileName=code.pdf&anyway=true${query}`)
    .set('Authorization', bearer('admin')).set('Content-Type', 'application/pdf').send(pdf(...LINES, '1.4 Services must name a contact person.'))

  it('is tied to the PDF it was made from', async () => {
    const res = await uploadThird('&madeChecklist=true')
    expect(res.status).toBe(201)
    expect(await versions.madeFromOf(G)).toMatchObject({ id: res.body.version.id, versionNo: 3 })
  })

  it('keeps its PDF when another one is uploaded', async () => {
    await uploadThird()
    expect(await versions.madeFromOf(G)).toMatchObject({ id: pdfIds[0] })
  })
})

describe('starting an update', () => {
  it('runs in the background from the PDF the checklist was made from, and then waits for a review', async () => {
    expect(await latest()).toBeNull()
    const res = await start()
    expect(res.status).toBe(202)
    expect(res.body.update).toMatchObject({ kind: 'update', status: 'running', from: { id: pdfIds[0], versionNo: 1 }, to: { id: pdfIds[1], versionNo: 2 }, result: null })
    await settle()
    expect(runs[0].input.items.map((i) => i.itemId)).toEqual(['a', 'b'])
    expect((await versions.list(G)).draft).toBeNull()
    await runs[0].finish()
    expect(await latest()).toMatchObject({ status: 'review', costUsd: 0.6, result: { questions: [{ kind: 'changed' }, { kind: 'remove' }, { kind: 'new' }] }, usage: { b: { links: 2, audits: 1 } } })
    expect(await texts()).toEqual(['Is age verified twice?', 'Are records kept?', 'Is there a report button?'])
    expect((await versions.list(G)).next).toBe('2.0')
  })

  it('makes one run when two admins press the button', async () => {
    const [one, two] = await Promise.all([start(), start()])
    expect([one.status, two.status].sort()).toEqual([200, 202])
    expect(two.body.update.id).toBe(one.body.update.id)
    await settle()
    expect(runs).toHaveLength(1)
  })

  it('says so before starting when there is no Claude key', async () => {
    key = ''
    const res = await start()
    expect([res.status, res.body.error]).toEqual([503, 'No Claude key is set on the server.'])
    expect(updates.rows).toEqual([])
  })

  it('needs the draft saved or discarded first', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'My own words?' }, 'admin-1')
    const res = await start()
    expect([res.status, res.body.error]).toEqual([409, 'Save or discard your changes first.'])
    expect(await texts()).toContain('My own words?')
  })

  it.each([
    ['the same PDF twice', () => ({ fromVersionId: pdfIds[1] }), 400],
    ['a PDF that does not exist', () => ({ toVersionId: 'nope' }), 404],
    ['an unknown kind', () => ({ kind: 'other' }), 400],
    ['a new checklist where there is one', () => ({ kind: 'create' }), 409],
  ])('refuses %s', async (_, body, status) => {
    expect((await start(body())).status).toBe(status)
    expect(updates.rows).toEqual([])
  })

  it('asks which PDF to start from when that is not known', async () => {
    memory.saved[0].basedOnVersionId = null
    const res = await start()
    expect([res.status, res.body.error]).toEqual([409, 'Choose the PDF that the checklist was made from.'])
    expect((await start({ fromVersionId: pdfIds[0] })).status).toBe(202)
  })

  it('makes a first checklist from a PDF, every question new', async () => {
    memory.saved.length = 0
    memory.live.set(G, [])
    expect((await start({ kind: 'create' })).body.update).toMatchObject({ kind: 'create', from: null, to: { versionNo: 2 } })
    await settle()
    await runs[0].finish()
    expect((await latest()).status).toBe('review')
  })

  it('is for admins; a head auditor sees that it runs, but no result', async () => {
    expect((await send('post', '/checklist-update', { kind: 'update', toVersionId: pdfIds[1] }, 'head_auditor')).status).toBe(403)
    await toReview()
    expect(await latest('head_auditor')).toMatchObject({ status: 'review', result: null })
  })
})

describe('while it runs', () => {
  it('locks the checklist and its two PDFs', async () => {
    await start()
    for (const res of [
      await send('patch', '/checklist-draft/items/a', { itemDescription: 'x?' }), await send('post', '/checklist-draft/save'),
      await send('delete', '/checklist-draft'), await send('post', `/checklist-versions/${memory.saved[0].id}/restore`),
    ]) expect([res.status, res.body.error]).toEqual([409, 'The checklist is being updated with AI. Wait until it is finished.'])
    const del = await send('delete', `/versions/${pdfIds[0]}`)
    expect([del.status, del.body.error]).toEqual([409, 'A checklist update uses this PDF. Finish it first.'])
  })

  it.each([
    ['Claude is out of credit', new WholeDocumentError('credit'), /credit is used up/],
    ['Claude is down', new WholeDocumentError('failed'), /could not be reached/],
    ['Claude refuses', new WholeDocumentError('declined'), /declined/],
    ['the answer is cut short', new WholeDocumentError('cut_short'), /cut short\. Nothing was changed/],
    ['something else breaks', new Error('secret detail'), /^The update stopped because of an error\. Nothing was changed\./],
  ])('changes nothing and says why when %s', async (_, err, message) => {
    await start()
    await settle()
    await runs[0].fail(err)
    expect(await latest()).toMatchObject({ status: 'failed', reason: expect.stringMatching(message) })
    expect((await versions.list(G)).draft).toBeNull()
    expect((await start()).status).toBe(202)
  })

  it('is marked as stopped after a server restart, and can be started again', async () => {
    updates.rows.push({ id: 'lost', guidelineId: G, kind: 'update', fromVersionId: pdfIds[0], fromVersionNo: 1, fromLabel: null, toVersionId: pdfIds[1], toVersionNo: 2, toLabel: null, status: 'running', reason: null, result: null, costUsd: null, startedBy: null, startedAt: now.toISOString(), beatAt: now.toISOString(), finishedAt: null } satisfies UpdateRow)
    await jobs.stopLost()
    expect((await latest()).status).toBe('running')
    now = new Date(now.getTime() + 121_000)
    await jobs.stopLost()
    expect(await latest()).toMatchObject({ status: 'stopped', reason: expect.stringMatching(/restarted.*Nothing was changed/) })
    expect((await start()).status).toBe(202)
  })

  it('unlocks the checklist as soon as its server was silent for two minutes', async () => {
    await start()
    await settle()
    now = new Date(now.getTime() + 121_000)
    expect((await send('patch', '/checklist-draft/items/a', { itemDescription: 'My own words?' })).status).toBe(200)
    expect((await latest()).status).toBe('stopped')
  })

  it('writes no draft when it was marked as stopped in the meantime', async () => {
    await start()
    await settle()
    updates.rows[0].status = 'stopped'
    await runs[0].finish()
    expect((await versions.list(G)).draft).toBeNull()
  })

  it('asks for a review when Claude did not judge every change, also when no question changed', async () => {
    await start()
    await settle()
    await runs[0].finish('unjudged')
    expect(await latest()).toMatchObject({ status: 'review', result: { outcomes: [{ outcome: 'not_judged' }] } })
  })

  it('keeps the paid result through a short database error', async () => {
    await start()
    await settle()
    const patch = updates.repo.patch
    let failures = 2
    updates.repo.patch = async (id, change, status) => {
      if (change.status === 'review' && failures > 0) { failures -= 1; throw new Error('connection lost') }
      return patch(id, change, status)
    }
    await runs[0].finish()
    expect((await latest()).status).toBe('review')
    expect(await texts()).toContain('Is age verified twice?')
  })

  it('finishes a paid update whose server stopped just before the review', async () => {
    const { result: paid } = OUTCOMES.full
    updates.rows.push({ id: 'paid', guidelineId: G, kind: 'update', fromVersionId: pdfIds[0], fromVersionNo: 1, fromLabel: null, toVersionId: pdfIds[1], toVersionNo: 2, toLabel: null, status: 'running', reason: null, result: paid, costUsd: 0.6, startedBy: null, startedAt: now.toISOString(), beatAt: now.toISOString(), finishedAt: null } satisfies UpdateRow)
    now = new Date(now.getTime() + 121_000)
    await jobs.stopLost()
    expect((await latest()).status).toBe('review')
    expect(await texts()).toEqual(['Is age verified twice?', 'Are records kept?', 'Is there a report button?'])
    expect((await versions.list(G)).next).toBe('2.0')
  })

  it('ends without a review when nothing has to change', async () => {
    await start()
    await settle()
    await runs[0].finish('nothing')
    expect((await latest()).status).toBe('nothing_changed')
    expect((await versions.list(G)).draft).toBeNull()
  })
})

describe('the review', () => {
  it('allows edits by hand, and keeps them', async () => {
    await toReview()
    expect((await send('patch', '/checklist-draft/items/a', { itemDescription: 'My own words?' })).status).toBe(200)
    expect(await texts()).toContain('My own words?')
  })

  it('undoes a change and a new question', async () => {
    await toReview()
    const res = await send('post', '/checklist-update/items/a/undo')
    expect(res.status).toBe(200)
    expect(res.body.update.result.questions[0].decision).toBe('undone')
    expect(res.body.draft.items[0].itemDescription).toBe('Is age verified?')
    await send('post', '/checklist-update/items/n/undo')
    expect(await texts()).toEqual(['Is age verified?', 'Are records kept?'])
    expect((await send('post', '/checklist-update/items/nope/undo')).status).toBe(404)
  })

  it('removes or keeps a question, and can change its mind', async () => {
    await toReview()
    const decide = (decision: string) => send('post', '/checklist-update/items/b/removal', { decision })
    expect((await decide('remove')).body.update.result.questions[1].decision).toBe('removed')
    expect(await texts()).not.toContain('Are records kept?')
    expect((await decide('keep')).body.update.result.questions[1].decision).toBe('kept')
    expect(await texts()).toContain('Are records kept?')
    expect((await decide('maybe')).status).toBe(400)
    expect((await send('post', '/checklist-update/items/a/removal', { decision: 'remove' })).status).toBe(404)
  })

  it('ends as "nothing to change" after the last change is undone, without v2.0', async () => {
    await toReview()
    for (const path of ['a/undo', 'n/undo']) await send('post', `/checklist-update/items/${path}`)
    expect((await latest()).status).toBe('review')
    await send('post', '/checklist-update/items/b/removal', { decision: 'keep' })
    expect((await latest()).status).toBe('nothing_changed')
    expect((await versions.list(G)).draft).toBeNull()
    expect(await saved()).toEqual(['1.0'])
  })

  it('leaves only your own edits, as v1.1, after every change of the update is undone', async () => {
    await toReview()
    await send('patch', '/checklist-draft/items/b', { itemDescription: 'Are records kept well?' })
    for (const path of ['a/undo', 'n/undo']) await send('post', `/checklist-update/items/${path}`)
    await send('post', '/checklist-update/items/b/removal', { decision: 'keep' })
    expect((await latest()).status).toBe('nothing_changed')
    expect(await texts()).toEqual(['Is age verified?', 'Are records kept well?'])
    await send('post', '/checklist-draft/save')
    expect(await saved()).toEqual(['1.1', '1.0'])
  })

  it('uses an undone change again', async () => {
    await toReview()
    for (const id of ['a', 'n']) {
      await send('post', `/checklist-update/items/${id}/undo`)
      expect((await send('post', `/checklist-update/items/${id}/redo`)).status).toBe(200)
    }
    expect(await texts()).toEqual(['Is age verified twice?', 'Are records kept?', 'Is there a report button?'])
    expect((await latest()).result.questions.map((q: { decision: string }) => q.decision)).toEqual(['applied', 'waiting', 'applied'])
    expect((await send('post', '/checklist-update/items/a/redo')).status).toBe(404)
    expect((await send('post', '/checklist-update/items/a/redo', undefined, 'head_auditor')).status).toBe(403)
  })

  it('is over without a change when it had nothing to save', async () => {
    await start()
    await settle()
    await runs[0].finish('unjudged')
    await jobs.finishReview(G, 'discarded')
    expect((await latest()).status).toBe('nothing_changed')
  })

  it('also when the only thing was a removal that is kept', async () => {
    await toReview('removal')
    await send('post', '/checklist-update/items/b/removal', { decision: 'keep' })
    expect((await latest()).status).toBe('nothing_changed')
  })

  it('saves as v2.0 with undecided questions kept, and closes the review', async () => {
    await toReview()
    expect((await send('post', '/checklist-draft/save')).status).toBe(200)
    expect(await saved()).toEqual(['2.0', '1.0'])
    expect(memory.live.get(G)!.map((i) => i.itemId)).toEqual(['a', 'b', 'n'])
    expect((await latest()).status).toBe('saved')
    expect((await send('delete', `/versions/${pdfIds[0]}`)).status).toBe(200)
    expect((await latest()).result.questions).toHaveLength(3)
  })

  it('leaves the library alone when it is discarded', async () => {
    await toReview()
    await send('delete', '/checklist-draft')
    expect((await latest()).status).toBe('discarded')
    expect(await saved()).toEqual(['1.0'])
  })

  it('must be finished before the next update, a restore, or deleting its PDFs', async () => {
    await toReview('removal')
    const message = 'Finish the review of the checklist update first.'
    expect((await start()).body.error).toBe(message)
    expect((await send('post', `/checklist-versions/${memory.saved[0].id}/edit`)).body.error).toBe(message)
    expect((await send('delete', `/versions/${pdfIds[1]}`)).status).toBe(409)
  })

  it('closes a review whose draft was saved or discarded elsewhere', async () => {
    await toReview()
    memory.drafts.clear()
    expect((await latest()).status).toBe('discarded')
  })
})
