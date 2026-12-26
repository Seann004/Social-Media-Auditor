import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import type { AppSetupResponse } from '../../../../../src/features/evidence/types'
import AppSetup from '../../../../../src/features/evidence/components/AppSetup'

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
const teen = { id: 'a1', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: [], untouched: false, hasPassword: true, hasSavedSignIn: false, updatedAt: '' } as const
const setup = (hasSavedSignIn = false): AppSetupResponse => ({
  app: { appUrl: 'https://app.example', loginDomains: [], updatedAt: '' },
  accounts: [{ ...teen, hasSavedSignIn }],
  secretKeyConfigured: true,
})
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })

beforeEach(() => {
  vi.useFakeTimers()
  openSignInWindow.mockReset().mockResolvedValue({ windowId: 'w1' })
  getSignInPicture.mockReset().mockResolvedValue({ url: 'blob:signin', width: 1200, height: 600 })
  sendSignInClick.mockReset().mockResolvedValue(undefined)
  sendSignInKeys.mockReset().mockResolvedValue(undefined)
  signInDone.mockReset().mockResolvedValue(undefined)
  signInCancel.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function openWindow(onSaved = vi.fn()): Promise<HTMLElement> {
  render(<AppSetup projectId="p1" setup={setup()} onSaved={onSaved} />)
  fireEvent.click(screen.getByRole('button', { name: 'Sign in Teen 15' }))
  await settle()
  return screen.getByRole('region', { name: 'Sign in to the app as Teen 15' })
}

describe('Sign in through SafetyAudit: the account row', () => {
  it('shows a Sign in button on each account', () => {
    render(<AppSetup projectId="p1" setup={setup()} onSaved={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Sign in Teen 15' })).toBeEnabled()
  })

  it('offers no Sign in on a server without the secret key', () => {
    render(<AppSetup projectId="p1" setup={setup()} onSaved={vi.fn()} canWriteAccounts={false} />)
    expect(screen.queryByRole('button', { name: 'Sign in Teen 15' })).not.toBeInTheDocument()
  })

  it('disables Sign in while a run is going', () => {
    render(<AppSetup projectId="p1" setup={setup()} onSaved={vi.fn()} runActive />)
    expect(screen.getByRole('button', { name: 'Sign in Teen 15' })).toBeDisabled()
  })

  it('says "Sign-in saved" only when the server has one', () => {
    const { rerender } = render(<AppSetup projectId="p1" setup={setup(false)} onSaved={vi.fn()} />)
    expect(screen.queryByText('Sign-in saved')).not.toBeInTheDocument()
    rerender(<AppSetup projectId="p1" setup={setup(true)} onSaved={vi.fn()} />)
    expect(screen.getByText('Sign-in saved')).toBeInTheDocument()
  })
})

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
    const win = await openWindow()
    const picture = within(win).getByRole('img', { name: 'Live view of the app page' })
    picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 150, right: 300, bottom: 150, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.pointerDown(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.pointerUp(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    picture.focus()
    fireEvent.keyDown(picture, { key: 'a' })
    fireEvent.keyDown(picture, { key: 'Enter' })
    await settle()
    expect(sendSignInClick).toHaveBeenCalledWith('p1', 'w1', 120, 60)
    expect(sendSignInKeys.mock.calls.map((c) => c[2])).toEqual([{ text: 'a' }, { key: 'Enter' }])
  })

  it('Done saves, closes the window and reloads the accounts', async () => {
    const onSaved = vi.fn()
    const win = await openWindow(onSaved)
    fireEvent.click(within(win).getByRole('button', { name: 'Done' }))
    await settle()
    expect(signInDone).toHaveBeenCalledWith('p1', 'w1')
    expect(onSaved).toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Sign in to the app as Teen 15' })).not.toBeInTheDocument()
  })

  it('Cancel closes the window, saves nothing and leaves the row as it was', async () => {
    const onSaved = vi.fn()
    const win = await openWindow(onSaved)
    fireEvent.click(within(win).getByRole('button', { name: 'Cancel' }))
    await settle()
    expect(signInCancel).toHaveBeenCalledWith('p1', 'w1')
    expect(signInDone).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Sign in to the app as Teen 15' })).not.toBeInTheDocument()
    expect(screen.queryByText('Sign-in saved')).not.toBeInTheDocument()
  })

  it('shows a refusal in the window', async () => {
    openSignInWindow.mockRejectedValue(new api.EvidenceApiError(409, "A check is running on this project: sign in once it's finished."))
    const win = await openWindow()
    expect(within(win).getByRole('alert')).toHaveTextContent("A check is running on this project: sign in once it's finished.")
    expect(within(win).queryByRole('button', { name: 'Done' })).not.toBeInTheDocument()
    fireEvent.click(within(win).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Sign in to the app as Teen 15' })).not.toBeInTheDocument()
  })

  it('fits a phone-width screen: the picture scales down and the buttons wrap', async () => {
    const win = await openWindow()
    expect(within(win).getByRole('img', { name: 'Live view of the app page' }).className).toMatch(/\bw-full\b.*\bh-auto\b|\bh-auto\b.*\bw-full\b/)
    expect(within(win).getByRole('button', { name: 'Done' }).parentElement!.className).toMatch(/\bflex-wrap\b/)
  })
})
