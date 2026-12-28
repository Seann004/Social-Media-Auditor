import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compareVersions, fetchTracking, fetchVersionFile, previewAddress, previewNewAddress, setFrequency, TrackingApiError, trackNewGuideline, uploadVersion } from '../../../../src/features/guidelineTracking/api'
import { useStore } from '../../../../src/store/useStore'

const send = vi.fn()
const reply = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

beforeEach(() => {
  send.mockReset()
  vi.stubGlobal('fetch', send)
  useStore.setState({ authToken: 'token-1' } as never)
})
afterEach(() => vi.unstubAllGlobals())

describe('guideline tracking api', () => {
  it('asks with the session of the signed-in user', async () => {
    send.mockResolvedValue(reply({ source: null, versions: [], checks: [] }))
    expect(await fetchTracking('G 1')).toEqual({ source: null, versions: [], checks: [] })
    const [url, init] = send.mock.calls[0]
    expect(url).toMatch(/\/guidelines\/G%201\/tracking$/)
    expect(init.headers.Authorization).toBe('Bearer token-1')
  })

  it('sends a PDF as it is, with its name in the address', async () => {
    send.mockResolvedValue(reply({ version: { id: 'v1' }, state: {} }, 201))
    const file = new File(['%PDF-1.4'], 'Code & guidance.pdf', { type: '' })
    await uploadVersion('G1', { file, label: '2020 edition', placement: 'oldest' })
    const [url, init] = send.mock.calls[0]
    const query = new URL(url, 'http://x').searchParams
    expect(Object.fromEntries(query)).toEqual({ fileName: 'Code & guidance.pdf', label: '2020 edition', placement: 'oldest' })
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('application/pdf')
    expect(init.body).toBe(file)
  })

  it('opens an address for a guideline that does not exist yet, and then creates it', async () => {
    send.mockResolvedValueOnce(reply({ kind: 'pdf', url: 'https://x.test/a.pdf', pageCount: 3 }))
    send.mockResolvedValueOnce(reply({ guidelineId: 'G9', check: { status: 'first_version' }, state: {} }, 201))
    await previewNewAddress('New Code', 'https://x.test/a.pdf')
    const done = await trackNewGuideline('New Code', { url: 'https://x.test/a.pdf', mode: 'file', frequency: 'weekly' })
    expect(done.guidelineId).toBe('G9')
    const [[openUrl, opened], [createUrl, created]] = send.mock.calls
    expect([openUrl, opened.method, JSON.parse(opened.body)]).toEqual([expect.stringMatching(/\/guideline-tracking\/preview$/), 'POST', { name: 'New Code', url: 'https://x.test/a.pdf' }])
    expect([createUrl, created.method, JSON.parse(created.body)]).toEqual([
      expect.stringMatching(/\/guideline-tracking\/guidelines$/), 'POST', { name: 'New Code', url: 'https://x.test/a.pdf', mode: 'file', frequency: 'weekly' },
    ])
  })

  it('changes only how often a website is checked', async () => {
    send.mockResolvedValue(reply({ state: {} }))
    await setFrequency('G1', 'daily')
    const [url, init] = send.mock.calls[0]
    expect([url, init.method, JSON.parse(init.body)]).toEqual([expect.stringMatching(/\/guidelines\/G1\/tracking$/), 'PATCH', { frequency: 'daily' }])
  })

  it("shows the server's own sentence when it refuses", async () => {
    send.mockResolvedValue(reply({ error: 'The website refused the automated visit.' }, 422))
    await expect(previewAddress('G1', 'https://x.test')).rejects.toMatchObject({ status: 422, message: 'The website refused the automated visit.' })
  })

  it('keeps what kept the app out, and how alike an upload was', async () => {
    send.mockResolvedValueOnce(reply({ error: 'No.', problem: 'unreachable' }, 422))
    await expect(previewAddress('G1', 'https://x.test')).rejects.toMatchObject({ problem: 'unreachable', share: null })
    send.mockResolvedValueOnce(reply({ error: 'Another document?', share: 0.2, needsAnyway: true }, 409))
    const file = new File(['%PDF-1.4'], 'a.pdf')
    await expect(uploadVersion('G1', { file, label: '', placement: 'newest' })).rejects.toMatchObject({ share: 0.2, needsAnyway: true, problem: null })
    send.mockResolvedValueOnce(reply({ version: { id: 'v1' }, state: {} }, 201))
    await uploadVersion('G1', { file, label: '', placement: 'newest', anyway: true })
    expect(send.mock.calls[2][0]).toContain('anyway=true')
  })

  it('has a plain sentence for a reply that is not from our server', async () => {
    send.mockResolvedValue(reply('<html>Bad gateway</html>', 502))
    const failure = await compareVersions('G1', 'a', 'b').catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(TrackingApiError)
    expect((failure as Error).message).not.toContain('html')
  })

  it('says the server could not be reached', async () => {
    send.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(fetchTracking('G1')).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/could not reach the server/i) })
  })

  it('does not ask without a session', async () => {
    useStore.setState({ authToken: null } as never)
    await expect(fetchTracking('G1')).rejects.toMatchObject({ status: 401 })
    expect(send).not.toHaveBeenCalled()
  })

  it('brings a saved document back as bytes', async () => {
    send.mockResolvedValue(new Response(new Uint8Array([37, 80, 68, 70])))
    expect([...(await fetchVersionFile('G1', 'v1'))]).toEqual([37, 80, 68, 70])
  })
})
