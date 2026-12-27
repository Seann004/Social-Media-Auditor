import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  estimateWholeDocumentCost,
  getWholeDocumentInfo,
  getWholeDocumentJob,
  startWholeDocument,
} from '../../../../src/features/generator/wholeDocumentApi'
import { useStore } from '../../../../src/store/useStore'

const send = vi.fn()
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const PRICES = { inputPerMTok: 2, outputPerMTok: 10 }

beforeEach(() => {
  send.mockReset()
  vi.stubGlobal('fetch', send)
  useStore.setState({ authToken: 'token-1' } as never)
})
afterEach(() => vi.unstubAllGlobals())

describe('estimateWholeDocumentCost', () => {
  it('estimates the EDPB PDF (213,000 characters) at about $1.20: the sections request, four parts, the merge, the checks and the review', () => {
    expect(estimateWholeDocumentCost(213_000, PRICES)).toBe(1.2)
  })

  it('adds no sections cost for a document of exactly 60,000 characters, and adds it just above', () => {
    expect(estimateWholeDocumentCost(60_000, PRICES)).toBe(estimateWholeDocumentCost(59_996, PRICES))
    expect(estimateWholeDocumentCost(60_004, PRICES)).toBeGreaterThanOrEqual(estimateWholeDocumentCost(60_000, PRICES) + 0.04)
  })

  it('estimates an empty document at $0.03, all three requests included', () => {
    expect(estimateWholeDocumentCost(0, PRICES)).toBe(0.03)
  })
})

describe('the whole-document calls', () => {
  it('sends only the text when no platform is given', async () => {
    send.mockResolvedValueOnce(reply({ jobId: 'job-1' }, 202))
    await startWholeDocument('Article 5.')
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ text: 'Article 5.' })
  })

  it('use the right paths and methods, with the token', async () => {
    send.mockResolvedValueOnce(reply({ available: true, model: 'claude-sonnet-5-5', inputPerMTok: 2, outputPerMTok: 10, maxChars: 1_500_000 }))
    send.mockResolvedValueOnce(reply({ jobId: 'job-1' }, 202))
    send.mockResolvedValueOnce(reply({ jobId: 'job-1', status: 'running', startedAt: '2026-12-21T10:00:00.000Z' }))

    expect((await getWholeDocumentInfo()).available).toBe(true)
    expect(await startWholeDocument('Article 5.', 'Gaming')).toEqual({ jobId: 'job-1' })
    expect((await getWholeDocumentJob('job 1')).status).toBe('running')

    const [[infoUrl, info], [startUrl, started], [jobUrl, job]] = send.mock.calls
    expect(infoUrl).toMatch(/\/generator\/whole-document\/info$/)
    expect(info.method ?? 'GET').toBe('GET')
    expect(startUrl).toMatch(/\/generator\/whole-document$/)
    expect(started.method).toBe('POST')
    expect(JSON.parse(started.body)).toEqual({ text: 'Article 5.', platform: 'Gaming' })
    expect(jobUrl).toMatch(/\/generator\/whole-document\/job%201$/)
    for (const init of [info, started, job]) expect(init.headers.Authorization).toBe('Bearer token-1')
  })
})
