import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiJsonOptions } from '../../../../src/features/evidence/aiCall.js'
import { createItemPlaces, placeHash } from '../../../../src/features/evidence/itemPlace.js'
import { createMemoryItemPlaces } from '../../../../src/features/evidence/itemPlaceRepository.js'
import { sortAfterSaving } from '../../../../src/features/evidence/itemPlaceTrigger.js'

const A = { id: 'a', text: 'Question A?', name: null, helpText: null }
const B = { id: 'b', text: 'Question B?', name: null, helpText: null }
let server: Server
let base: string
let asked: string[][]
let release: () => void
let held: Promise<void>
let fails: boolean
let repo: ReturnType<typeof createMemoryItemPlaces>

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  asked = []
  fails = false
  release = () => undefined
  held = Promise.resolve()
  repo = createMemoryItemPlaces({ g1: [A, B] })
  const call = async ({ user }: AiJsonOptions) => {
    const items = JSON.parse(String(user).slice(String(user).indexOf('{'))).items as { id: string; text: string }[]
    asked.push(items.map((i) => i.text))
    await held
    if (fails) throw new Error('the AI is away')
    return { content: { items: items.map(({ id }) => ({ id, group: 'look', part: 'privacy', needs: [], measure: 'none', why: 'Seen.' })) }, tokens: 1 }
  }
  const app = express()
  app.use(express.json())
  app.use(sortAfterSaving(repo, createItemPlaces({ repo, apiKey: 'k', model: 'm', call })))
  app.use('/api', (req, res) => void res.status(req.get('x-refuse') ? 403 : 201).json({ success: true }))
  await new Promise<void>((done) => (server = app.listen(0, '127.0.0.1', done)))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  release()
  await new Promise((done) => server.close(done))
  vi.restoreAllMocks()
})

const send = (method: string, path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const settled = () => new Promise((done) => setTimeout(done, 80))

describe('sorting what was just saved', () => {
  it('answers a saved guideline at once, and sorts its items afterwards', async () => {
    held = new Promise((done) => (release = done))
    expect((await send('POST', '/api/guidelines', { guideline: { guidelineId: 'g1' }, items: [] })).status).toBe(201)
    await vi.waitFor(() => expect(asked).toEqual([['Question A?', 'Question B?']]))
    expect((await repo.read([placeHash(A)])).size).toBe(0)
    release()
    await vi.waitFor(async () => expect((await repo.read([placeHash(A), placeHash(B)])).size).toBe(2))
  })

  it.each(['/api/guidelines/g1/checklist-draft/save', '/api/guidelines/g1/checklist-versions/v1/restore'])('sorts after POST %s', async (path) => {
    await send('POST', path)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
  })

  it('sorts only the item that was added or changed', async () => {
    await send('POST', '/api/projects/p1/checklist/items', { text: 'My own question?', itemName: 'Mine' })
    await vi.waitFor(() => expect(asked).toEqual([['My own question?']]))
    await send('PATCH', '/api/checklist/items/b', { text: 'Question B?' })
    await vi.waitFor(() => expect(asked).toEqual([['My own question?'], ['Question B?']]))
  })

  it('still answers when the sorting fails, and logs it', async () => {
    fails = true
    expect((await send('POST', '/api/guidelines', { guideline: { guidelineId: 'g1' }, items: [] })).status).toBe(201)
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled())
    expect((await repo.read([placeHash(A)])).size).toBe(0)
  })

  it('sorts nothing after a refused save, a reading request, or another request', async () => {
    await send('POST', '/api/guidelines', { guideline: { guidelineId: 'g1' } }, { 'x-refuse': '1' })
    await fetch(`${base}/api/guidelines`)
    await send('POST', '/api/projects/p1/results')
    await send('POST', '/api/guidelines', { guideline: null })
    await settled()
    expect(asked).toEqual([])
  })
})
