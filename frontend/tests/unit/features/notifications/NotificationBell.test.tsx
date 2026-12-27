import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/features/notifications/api', () => ({ fetchNotifications: vi.fn(), markRead: vi.fn() }))

import * as notificationsApi from '../../../../src/features/notifications/api'
import NotificationBell from '../../../../src/features/notifications/NotificationBell'
import type { Notice } from '../../../../src/features/notifications/types'

const api = vi.mocked(notificationsApi)
const notice = (id: string, over: Partial<Notice> = {}): Notice => ({
  id, kind: 'new_version', title: `News ${id}`, body: '1 added, 2 reworded.\n1 change makes it stricter.', link: `/guidelines/G1/compare?from=v1&to=${id}`,
  readAt: null, createdAt: '2026-03-01T09:00:00Z', ...over,
})

function Address() {
  const { pathname, search } = useLocation()
  return <p data-testid="address">{pathname + search}</p>
}

function open() {
  render(<MemoryRouter initialEntries={['/dashboard']}><Address /><NotificationBell /><p>Elsewhere</p></MemoryRouter>)
  return userEvent.setup()
}

const bell = () => screen.getByRole('button', { name: /^Notifications/ })
const panel = () => screen.findByRole('dialog', { name: 'Notifications' })

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchNotifications.mockResolvedValue({ notifications: [notice('n2'), notice('n1', { readAt: '2026-03-02T09:00:00Z' })], unread: 1 })
})
afterEach(() => vi.useRealTimers())

describe('NotificationBell', () => {
  it('shows how many are unread, and lists them newest first', async () => {
    const user = open()
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 1 unread'))
    await user.click(bell())
    const rows = within(await panel()).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('News n2')
    expect(rows[0]).toHaveTextContent('1 change makes it stricter.')
    expect(rows[0]).toHaveTextContent('Unread')
    expect(rows[1]).not.toHaveTextContent('Unread')
  })

  it('has a sign of its own for a finished audit', async () => {
    api.fetchNotifications.mockResolvedValue({ notifications: [notice('n1', { kind: 'audit_finished', title: 'The audit of "A" has finished', link: '/projects/p1' }), notice('n2', { kind: 'something_new' as never })], unread: 2 })
    const user = open()
    await user.click(bell())
    const [done, other] = within(await panel()).getAllByRole('listitem')
    expect(done).toHaveTextContent('has finished')
    expect(done.querySelector('svg')!.innerHTML).not.toBe(other.querySelector('svg')!.innerHTML)
  })

  it('opens what a notice is about, and marks it as read', async () => {
    api.markRead.mockResolvedValue({ notifications: [notice('n2', { readAt: 'now' })], unread: 0 })
    const user = open()
    await user.click(bell())
    await user.click(within(await panel()).getByRole('link', { name: /News n2/ }))
    expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/compare?from=v1&to=n2')
    expect(api.markRead).toHaveBeenCalledWith(['n2'])
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('gives a test account that needs reconnecting its own picture, and leads to its project', async () => {
    const news = { title: 'Teen 15 needs reconnecting', body: 'The app asks this account to log in.', link: '/projects/p1' }
    const known = [notice('a', { kind: 'new_version' }), notice('b', { kind: 'blocked' }), notice('c', { kind: 'check_failed' }), notice('d', { kind: 'possible_version' }), notice('e', { kind: 'a_kind_of_tomorrow' as never })]
    api.fetchNotifications.mockResolvedValue({ notifications: [notice('n3', { kind: 'account_reconnect', ...news }), ...known], unread: 6 })
    const user = open()
    await user.click(bell())
    const [mine, ...others] = within(await panel()).getAllByRole('listitem').map((row) => row.querySelector('svg')!.innerHTML)
    expect(others).not.toContain(mine)
    api.markRead.mockResolvedValue({ notifications: [], unread: 0 })
    await user.click(within(await panel()).getByRole('link', { name: /Teen 15 needs reconnecting/ }))
    expect(screen.getByTestId('address')).toHaveTextContent('/projects/p1')
  })

  it('does not mark a read one again', async () => {
    const user = open()
    await user.click(bell())
    await user.click(within(await panel()).getByRole('link', { name: /News n1/ }))
    expect(api.markRead).not.toHaveBeenCalled()
  })

  it('marks all as read', async () => {
    api.markRead.mockResolvedValue({ notifications: [notice('n2', { readAt: 'now' })], unread: 0 })
    const user = open()
    await user.click(bell())
    await user.click(within(await panel()).getByRole('button', { name: 'Mark all as read' }))
    expect(api.markRead).toHaveBeenCalledWith('all')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument())
  })

  it('says so when there is nothing yet', async () => {
    api.fetchNotifications.mockResolvedValue({ notifications: [], unread: 0 })
    const user = open()
    await user.click(bell())
    expect(await panel()).toHaveTextContent('Nothing yet. News about guidelines, test accounts and audits shows here.')
  })

  it('says why they cannot be shown, without losing the ones it has', async () => {
    api.fetchNotifications.mockRejectedValue(new Error('Could not reach the server.'))
    const user = open()
    await user.click(bell())
    expect(await within(await panel()).findByRole('alert')).toHaveTextContent('Could not reach the server.')
    api.fetchNotifications.mockResolvedValue({ notifications: [notice('n2')], unread: 1 })
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(await screen.findByText('News n2')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    api.fetchNotifications.mockRejectedValue(new Error('Could not reach the server.'))
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(api.fetchNotifications.mock.calls.length).toBeGreaterThanOrEqual(3))
    expect(screen.getByText('News n2')).toBeInTheDocument()
  })

  it('looks again every minute while the page is in view', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    open()
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 1 unread'))
    const calls = api.fetchNotifications.mock.calls.length
    api.fetchNotifications.mockResolvedValue({ notifications: [notice('n3'), notice('n2')], unread: 12 })
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(api.fetchNotifications.mock.calls.length).toBe(calls + 1)
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 12 unread'))
    expect(bell()).toHaveTextContent('9+')
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(api.fetchNotifications.mock.calls.length).toBe(calls + 1)
    vi.restoreAllMocks()
  })

  it('never shows an older answer over a newer one', async () => {
    let late: (value: Awaited<ReturnType<typeof api.fetchNotifications>>) => void = () => {}
    api.fetchNotifications.mockReturnValueOnce(new Promise((resolve) => { late = resolve }))
    open()
    api.fetchNotifications.mockResolvedValue({ notifications: [], unread: 0 })
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(api.fetchNotifications).toHaveBeenCalledTimes(2))
    await act(async () => late({ notifications: [notice('n2')], unread: 1 }))
    expect(bell()).toHaveAccessibleName('Notifications')
  })

  it('closes with Escape or a click elsewhere', async () => {
    const user = open()
    await user.click(bell())
    await panel()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(bell())
    await panel()
    fireEvent.mouseDown(screen.getByText('Elsewhere'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})
