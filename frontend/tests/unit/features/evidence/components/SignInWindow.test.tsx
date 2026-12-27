import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import AppSetup from '../../../../../src/features/evidence/components/AppSetup'
import { makeAccount, makeAppSetup } from '../../../../../src/features/evidence/testFixtures'
import type { SignInDoneResponse } from '../../../../../src/features/evidence/types'

vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../src/features/evidence/api')>()
  return {
    ...actual,
    openSignInWindow: vi.fn(),
    getSignInPicture: vi.fn(),
    sendSignInClick: vi.fn(),
    sendSignInKeys: vi.fn(),
    sendSignInDrag: vi.fn(),
    signInDone: vi.fn(),
    signInCancel: vi.fn(),
  }
})

const openSignInWindow = vi.mocked(api.openSignInWindow)
const getSignInPicture = vi.mocked(api.getSignInPicture)
const sendSignInClick = vi.mocked(api.sendSignInClick)
const sendSignInKeys = vi.mocked(api.sendSignInKeys)
const signInDone = vi.mocked(api.signInDone)
const signInCancel = vi.mocked(api.signInCancel)

const NEVER_LINE = 'Click and type in the picture. SafetyAudit never types or solves anything here.'
const NOBODY_YET = 'Nobody is signed in yet. Sign in on the picture, then press Done.'
const CANT_TELL = "This app shows visitors no log-in, so SafetyAudit can't tell."
const GONE = 'This sign-in window has closed. Open a new one.'
const QUESTION = 'Is Teen 15 signed in on the picture? Checks will start with this sign-in.'
const PICTURE_EVERY_MS = 700
const setup = makeAppSetup({ accounts: [makeAccount({ connection: 'not_connected', connectionCheckedAt: null })] })
const KEPT: SignInDoneResponse = { connected: true, canKeep: false, note: null }
const refused = (note: string, canKeep = false): SignInDoneResponse => ({ connected: false, canKeep, note })
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const settle = () => pass(0)

beforeEach(() => {
  vi.useFakeTimers()
  openSignInWindow.mockReset().mockResolvedValue({ windowId: 'w1' })
  getSignInPicture.mockReset().mockResolvedValue({ url: 'blob:signin', width: 1200, height: 600 })
  sendSignInClick.mockReset().mockResolvedValue(undefined)
  sendSignInKeys.mockReset().mockResolvedValue(undefined)
  signInDone.mockReset().mockResolvedValue(KEPT)
  signInCancel.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const theWindow = () => screen.getByRole('region', { name: 'Sign in to the app as Teen 15' })
const noWindow = () => expect(screen.queryByRole('region', { name: 'Sign in to the app as Teen 15' })).not.toBeInTheDocument()
const picture = () => within(theWindow()).getByRole('img', { name: 'Live view of the app page' })
async function press(name: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
async function clickInPicture(): Promise<void> {
  picture().getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 150, right: 300, bottom: 150, x: 0, y: 0, toJSON: () => ({}) })
  fireEvent.pointerDown(picture(), { clientX: 30, clientY: 15, pointerId: 1 })
  fireEvent.pointerUp(picture(), { clientX: 30, clientY: 15, pointerId: 1 })
  await settle()
}
/** A Done whose answer the test gives. */
function heldDone(): (answer: SignInDoneResponse) => Promise<void> {
  let answer: (value: SignInDoneResponse) => void = () => undefined
  signInDone.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
  return async (value) => {
    answer(value)
    await settle()
  }
}

let view: ReturnType<typeof render>
async function openWindow(onSaved = vi.fn()): Promise<HTMLElement> {
  view = render(<AppSetup projectId="p1" setup={setup} onSaved={onSaved} />)
  await press('Connect Teen 15')
  return theWindow()
}

describe('Sign in through SafetyAudit: the window', () => {
  it('opens under the row with the live picture, Done, Cancel and the never-types line', async () => {
    const win = await openWindow()
    expect(openSignInWindow).toHaveBeenCalledWith('p1', 'a1')
    expect(within(win).getByRole('img', { name: 'Live view of the app page' })).toHaveAttribute('src', 'blob:signin')
    expect(within(win).getByRole('button', { name: 'Done' })).toBeInTheDocument()
    expect(within(win).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(within(win).getByText(NEVER_LINE)).toBeInTheDocument()
    expect(getSignInPicture).toHaveBeenCalledWith('p1', 'w1')
  })

  it('sends a click, scaled to the page, and typed text with a key', async () => {
    await openWindow()
    await clickInPicture()
    picture().focus()
    fireEvent.keyDown(picture(), { key: 'a' })
    fireEvent.keyDown(picture(), { key: 'Enter' })
    await settle()
    expect(sendSignInClick).toHaveBeenCalledWith('p1', 'w1', 120, 60)
    expect(sendSignInKeys.mock.calls.map((c) => c[2])).toEqual([{ text: 'a' }, { key: 'Enter' }])
  })

  it('sends the inputs one after another, so that they arrive in the order they were made', async () => {
    let arrived: () => void = () => undefined
    sendSignInClick.mockReturnValueOnce(new Promise((resolve) => { arrived = resolve }))
    await openWindow()
    await clickInPicture()
    fireEvent.keyDown(picture(), { key: 'Enter' })
    await settle()
    expect(sendSignInKeys).not.toHaveBeenCalled()
    arrived()
    await settle()
    expect(sendSignInKeys).toHaveBeenCalledWith('p1', 'w1', { key: 'Enter' })
  })

  it('closes a window that opens only after it was cancelled', async () => {
    let open: (value: { windowId: string }) => void = () => undefined
    openSignInWindow.mockReturnValueOnce(new Promise((resolve) => { open = resolve }))
    await openWindow()
    await press('Cancel')
    noWindow()
    expect(signInCancel).not.toHaveBeenCalled()
    open({ windowId: 'late' })
    await settle()
    expect(signInCancel).toHaveBeenCalledWith('p1', 'late')
    noWindow()
  })

  it('Done says that the sign-in is being checked, then closes the window and reloads the accounts', async () => {
    const answer = heldDone()
    const onSaved = vi.fn()
    const win = await openWindow(onSaved)
    await press('Done')
    expect(signInDone).toHaveBeenCalledWith('p1', 'w1', false)
    expect(within(win).getByText('Checking the sign-in…')).toBeInTheDocument()
    expect(within(win).queryByText('Sending…')).not.toBeInTheDocument()
    expect(within(win).getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(within(win).getByRole('button', { name: 'Cancel' })).toBeEnabled()
    await clickInPicture()
    expect(sendSignInClick).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    await answer(KEPT)
    noWindow()
    expect(onSaved).toHaveBeenCalledTimes(1)
    // A click made meanwhile isn't kept for later either.
    expect(sendSignInClick).not.toHaveBeenCalled()
  })

  it('stays open and says why when nobody is signed in yet', async () => {
    signInDone.mockResolvedValueOnce(refused(NOBODY_YET))
    const onSaved = vi.fn()
    const win = await openWindow(onSaved)
    await press('Done')
    expect(within(win).getByRole('alert')).toHaveTextContent(NOBODY_YET)
    expect(within(win).queryByText('Checking the sign-in…')).not.toBeInTheDocument()
    expect(within(win).queryByRole('button', { name: 'Keep it anyway' })).not.toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
    await clickInPicture()
    expect(sendSignInClick).toHaveBeenCalledTimes(1)
    await press('Done')
    noWindow()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it("offers to keep a sign-in that SafetyAudit can't tell about, and asks once before it does", async () => {
    signInDone.mockResolvedValueOnce(refused(CANT_TELL, true))
    const onSaved = vi.fn()
    const win = await openWindow(onSaved)
    expect(within(win).queryByRole('button', { name: 'Keep it anyway' })).not.toBeInTheDocument()
    await press('Done')
    expect(within(win).getByRole('alert')).toHaveTextContent(CANT_TELL)
    await press('Keep it anyway')
    expect(within(win).getByText(QUESTION)).toBeInTheDocument()
    await press('No, go back')
    expect(within(win).queryByText(QUESTION)).not.toBeInTheDocument()
    expect(signInDone).toHaveBeenCalledTimes(1)
    await press('Keep it anyway')
    await press('Yes, keep it')
    expect(signInDone).toHaveBeenLastCalledWith('p1', 'w1', true)
    noWindow()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('starts that question on the harmless answer, so that pressing Enter twice keeps nothing', async () => {
    signInDone.mockResolvedValue(refused(CANT_TELL, true))
    const win = await openWindow()
    await press('Done')
    within(win).getByRole('button', { name: 'Keep it anyway' }).focus()
    await press('Keep it anyway')
    expect(within(win).getByRole('button', { name: 'No, go back' })).toHaveFocus()
    // Back where the question was asked from, so that the keyboard isn't lost.
    await press('No, go back')
    expect(within(win).getByRole('button', { name: 'Keep it anyway' })).toHaveFocus()
  })

  it('takes the offer back once the page is used again: it may hold another sign-in by then', async () => {
    signInDone.mockResolvedValue(refused(CANT_TELL, true))
    const win = await openWindow()
    await press('Done')
    await press('Keep it anyway')
    await clickInPicture()
    expect(within(win).queryByText(QUESTION)).not.toBeInTheDocument()
    expect(within(win).queryByRole('button', { name: 'Keep it anyway' })).not.toBeInTheDocument()
    // Offered again, it asks again.
    await press('Done')
    expect(within(win).getByRole('button', { name: 'Keep it anyway' })).toBeInTheDocument()
    expect(within(win).queryByText(QUESTION)).not.toBeInTheDocument()
  })

  it.each([
    ['refused', (say: (answer: SignInDoneResponse) => void) => say(refused(GONE))],
    ['failed', (_: unknown, fail: (err: Error) => void) => fail(new api.EvidenceApiError(404, GONE))],
  ])('a window cancelled while it was checked neither holds up nor speaks in the next one (%s)', async (_, late) => {
    let tell = (): void => undefined
    signInDone.mockReturnValueOnce(new Promise((resolve, reject) => { tell = () => late(resolve, reject) }))
    await openWindow()
    await press('Done')
    await press('Cancel')
    noWindow()
    openSignInWindow.mockResolvedValue({ windowId: 'w2' })
    await press('Connect Teen 15')
    await clickInPicture()
    expect(sendSignInClick).toHaveBeenCalledWith('p1', 'w2', 120, 60)
    expect(within(theWindow()).getByRole('button', { name: 'Done' })).toBeEnabled()
    tell()
    await settle()
    expect(within(theWindow()).queryByRole('alert')).not.toBeInTheDocument()
    expect(picture()).toBeInTheDocument()
  })

  it('never says that the window has closed while its sign-in is being kept', async () => {
    const answer = heldDone()
    const win = await openWindow()
    await press('Done')
    getSignInPicture.mockRejectedValue(new api.EvidenceApiError(404, GONE))
    await pass(PICTURE_EVERY_MS * 2)
    expect(within(win).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(win).getByText('Checking the sign-in…')).toBeInTheDocument()
    await answer(KEPT)
    noWindow()
  })

  it('says so when the window really closed meanwhile', async () => {
    signInDone.mockRejectedValue(new api.EvidenceApiError(404, GONE))
    const win = await openWindow()
    getSignInPicture.mockRejectedValue(new api.EvidenceApiError(404, GONE))
    await press('Done')
    await pass(PICTURE_EVERY_MS)
    expect(within(win).getByRole('alert')).toHaveTextContent(GONE)
    await press('Close')
    noWindow()
  })

  it('Cancel closes the window, saves nothing and leaves the row as it was', async () => {
    const onSaved = vi.fn()
    const win = await openWindow(onSaved)
    fireEvent.click(within(win).getByRole('button', { name: 'Cancel' }))
    await settle()
    expect(signInCancel).toHaveBeenCalledWith('p1', 'w1')
    expect(signInDone).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    noWindow()
    expect(screen.getByText('Not connected')).toBeInTheDocument()
  })

  it('shows a refusal in the window', async () => {
    openSignInWindow.mockRejectedValue(new api.EvidenceApiError(409, "A check is running on this project: sign in once it's finished."))
    const win = await openWindow()
    expect(within(win).getByRole('alert')).toHaveTextContent("A check is running on this project: sign in once it's finished.")
    expect(within(win).queryByRole('button', { name: 'Done' })).not.toBeInTheDocument()
    fireEvent.click(within(win).getByRole('button', { name: 'Close' }))
    noWindow()
  })

  it('comes into view by itself once its picture shows, and only then: the page stays where the person scrolls it', async () => {
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    getSignInPicture.mockResolvedValueOnce(null)
    await openWindow()
    expect(scrolled).not.toHaveBeenCalled()
    await pass(PICTURE_EVERY_MS)
    expect(scrolled.mock.instances).toEqual([theWindow()])
    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' })
    getSignInPicture.mockResolvedValue({ url: 'blob:next', width: 1200, height: 600 })
    await pass(PICTURE_EVERY_MS * 3)
    expect(scrolled).toHaveBeenCalledTimes(1)
  })

  it('fits a phone-width screen: the picture scales down and the buttons wrap', async () => {
    const win = await openWindow()
    expect(within(win).getByRole('img', { name: 'Live view of the app page' }).className).toMatch(/\bw-full\b.*\bh-auto\b|\bh-auto\b.*\bw-full\b/)
    expect(within(win).getByRole('button', { name: 'Done' }).parentElement!.className).toMatch(/\bflex-wrap\b/)
  })
})

describe('Sign in through SafetyAudit: leaving the page', () => {
  it('closes a window that is still open', async () => {
    await openWindow()
    view.unmount()
    await settle()
    expect(signInCancel).toHaveBeenCalledWith('p1', 'w1')
  })

  it('closes a window that is still open when the page is reloaded or closed', async () => {
    await openWindow()
    act(() => void window.dispatchEvent(new Event('pagehide')))
    await settle()
    expect(signInCancel.mock.calls).toEqual([['p1', 'w1']])
  })

  it('lets a check that was asked for finish when the page is reloaded or closed', async () => {
    await openWindow()
    heldDone()
    await press('Done')
    act(() => void window.dispatchEvent(new Event('pagehide')))
    await settle()
    expect(signInCancel).not.toHaveBeenCalled()
  })

  it('lets a check that was asked for finish, so that the sign-in is still kept', async () => {
    const answer = heldDone()
    const onSaved = vi.fn()
    await openWindow(onSaved)
    await press('Done')
    view.unmount()
    await settle()
    expect(signInCancel).not.toHaveBeenCalled()
    await answer(KEPT)
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(signInCancel).not.toHaveBeenCalled()
  })

  it('closes the window after a check that kept nothing: nobody is there to go on with it', async () => {
    const answer = heldDone()
    await openWindow()
    await press('Done')
    view.unmount()
    await answer(refused(NOBODY_YET))
    expect(signInCancel).toHaveBeenCalledWith('p1', 'w1')
  })
})
