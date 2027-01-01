import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import LiveRunView from '../../../../../src/features/evidence/components/LiveRunView'
import { makeRun } from '../../../../../src/features/evidence/testFixtures'

vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../src/features/evidence/api')>()
  return { ...actual, getLiveState: vi.fn(), getLivePicture: vi.fn(), sendLiveClick: vi.fn(), sendLiveKeys: vi.fn(), sendLiveDrag: vi.fn() }
})

const getLiveState = vi.mocked(api.getLiveState)
const getLivePicture = vi.mocked(api.getLivePicture)
const sendLiveClick = vi.mocked(api.sendLiveClick)
const sendLiveKeys = vi.mocked(api.sendLiveKeys)
const sendLiveDrag = vi.mocked(api.sendLiveDrag)

const REASON = 'The page asks to prove the visitor is human.'
const WAITING = { waiting: { reason: REASON, secondsLeft: 252 } }
const LINE = 'SafetyAudit never solves this itself. Clear it here and the check carries on.'
const appRun = makeRun({ id: 'run-1', status: 'capturing', source: 'app', finishedAt: null })
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  getLiveState.mockReset().mockResolvedValue({ waiting: null })
  getLivePicture.mockReset().mockResolvedValue({ url: 'blob:picture', width: 1200, height: 600 })
  sendLiveClick.mockReset().mockResolvedValue(undefined)
  sendLiveKeys.mockReset().mockResolvedValue(undefined)
  sendLiveDrag.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** The picture as the page shows it: 300 px wide for a 1 200 px page, so every point is multiplied by 4. */
async function shownPicture(): Promise<HTMLElement> {
  render(<LiveRunView mode="run" projectId="p1" run={appRun} />)
  await settle()
  const picture = screen.getByRole('img', { name: 'Live view of the app page' })
  picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 150, right: 300, bottom: 150, x: 0, y: 0, toJSON: () => ({}) })
  return picture
}

describe('LiveRunView while the AI works', () => {
  it('shows the live picture to watch, with no waiting box', async () => {
    const picture = await shownPicture()
    expect(picture).toHaveAttribute('src', 'blob:picture')
    expect(picture.className).toMatch(/\bw-full\b/)
    expect(picture.className).toMatch(/\bh-auto\b/)
    expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument()
  })

  it('sends nothing when the picture is clicked', async () => {
    const picture = await shownPicture()
    fireEvent.pointerDown(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.pointerUp(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.keyDown(picture, { key: 'Enter' })
    await settle()
    expect(sendLiveClick).not.toHaveBeenCalled()
    expect(sendLiveKeys).not.toHaveBeenCalled()
  })
})

describe('LiveRunView when the picture cannot be loaded', () => {
  it('says so instead of waiting for the first picture', async () => {
    getLivePicture.mockRejectedValue(new api.EvidenceApiError(200, 'The server sent a reply that could not be read.'))
    render(<LiveRunView mode="run" projectId="p1" run={appRun} />)
    await settle()
    expect(screen.getByText('The live picture could not be loaded. Trying again…')).toBeInTheDocument()
    expect(screen.queryByText('Waiting for the first picture…')).not.toBeInTheDocument()
  })
})

describe('LiveRunView while the run waits at a check', () => {
  beforeEach(() => getLiveState.mockResolvedValue(WAITING))

  it('shows the reason, the time left and that SafetyAudit never solves it', async () => {
    await shownPicture()
    expect(screen.getByText('Waiting for you')).toBeInTheDocument()
    expect(screen.getByText(REASON)).toBeInTheDocument()
    expect(screen.getByText('4:12 left')).toBeInTheDocument()
    expect(screen.getByText(LINE)).toBeInTheDocument()
  })

  it('sends a click at the place on the page, scaled from the picture', async () => {
    const picture = await shownPicture()
    fireEvent.pointerDown(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.pointerUp(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    await settle()
    expect(sendLiveClick).toHaveBeenCalledWith('p1', 'run-1', 120, 60)
    expect(sendLiveDrag).not.toHaveBeenCalled()
  })

  it('sends a whole drag once, on letting go, with times that only rise', async () => {
    const picture = await shownPicture()
    fireEvent.pointerDown(picture, { clientX: 10, clientY: 20, pointerId: 1 })
    await tick(40)
    fireEvent.pointerMove(picture, { clientX: 30, clientY: 20, pointerId: 1 })
    await tick(40)
    fireEvent.pointerMove(picture, { clientX: 60, clientY: 21, pointerId: 1 })
    await tick(40)
    fireEvent.pointerUp(picture, { clientX: 80, clientY: 21, pointerId: 1 })
    await settle()
    expect(sendLiveDrag).toHaveBeenCalledTimes(1)
    const path = sendLiveDrag.mock.calls[0][2]
    expect(path.map((p) => [p.x, p.y])).toEqual([[40, 80], [120, 80], [240, 84], [320, 84]])
    expect(path[0].t).toBe(0)
    for (let i = 1; i < path.length; i += 1) expect(path[i].t).toBeGreaterThan(path[i - 1].t)
    expect(sendLiveClick).not.toHaveBeenCalled()
  })

  it('sends typed text, then a key, while the picture has focus', async () => {
    const picture = await shownPicture()
    picture.focus()
    fireEvent.keyDown(picture, { key: '1' })
    fireEvent.keyDown(picture, { key: '2' })
    fireEvent.keyDown(picture, { key: 'Enter' })
    await settle()
    expect(sendLiveKeys.mock.calls.map((c) => c[2])).toEqual([{ text: '12' }, { key: 'Enter' }])
  })

  it('shows "Sending…" while an input is on its way', async () => {
    let finish!: () => void
    sendLiveClick.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    const picture = await shownPicture()
    fireEvent.pointerDown(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.pointerUp(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    await settle()
    expect(screen.getByText('Sending…')).toBeInTheDocument()
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(0) })
    expect(screen.queryByText('Sending…')).not.toBeInTheDocument()
  })

  it('closes the box when the run stops waiting, and the picture is watch-only again', async () => {
    const picture = await shownPicture()
    expect(screen.getByText('Waiting for you')).toBeInTheDocument()
    getLiveState.mockResolvedValue({ waiting: null })
    await tick(2000)
    expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument()
    fireEvent.pointerDown(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.pointerUp(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    await settle()
    expect(sendLiveClick).not.toHaveBeenCalled()
  })
})

describe('LiveRunView for other runs', () => {
  it.each([
    ['a pages run', makeRun({ id: 'run-2', status: 'capturing', source: 'pages', finishedAt: null })],
    ['a code run', makeRun({ id: 'run-3', status: 'capturing', source: 'repo', finishedAt: null })],
    ['a finished app run', makeRun({ id: 'run-4', status: 'completed', source: 'app' })],
    ['no run', null],
  ])('shows nothing and asks nothing for %s', async (_name, run) => {
    const { container } = render(<LiveRunView mode="run" projectId="p1" run={run} />)
    await tick(3000)
    expect(container).toBeEmptyDOMElement()
    expect(getLiveState).not.toHaveBeenCalled()
    expect(getLivePicture).not.toHaveBeenCalled()
  })
})
