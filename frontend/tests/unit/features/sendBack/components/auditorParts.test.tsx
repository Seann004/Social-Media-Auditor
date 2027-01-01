import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SentBackBanner from '../../../../../src/features/sendBack/components/SentBackBanner'
import SentBackNote from '../../../../../src/features/sendBack/components/SentBackNote'
import type { SendBackRow } from '../../../../../src/features/sendBack/types'

const row = (itemId: string, note: string, userId = 'ali'): SendBackRow => ({
  id: `${itemId}-${userId}`, projectId: 'p1', itemId, userId, sentBy: 'h', note, sentAt: '2027-01-02T10:00:00.000Z', answeredAt: null,
})

describe('the banner for questions sent back', () => {
  it('tells the auditor how many came back, and opens the Sent back tab', async () => {
    const onOpenTab = vi.fn()
    render(<SentBackBanner rows={[row('a1', 'one'), row('b1', 'two')]} forHead={false} onOpenTab={onOpenTab} />)
    expect(screen.getByText('The head auditor sent back 2 questions')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show them' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Open the Sent back tab' }))
    expect(onOpenTab).toHaveBeenCalledTimes(1)
  })

  it('names one question', () => {
    render(<SentBackBanner rows={[row('a1', 'one')]} forHead={false} onOpenTab={vi.fn()} />)
    expect(screen.getByText('The head auditor sent back 1 question')).toBeInTheDocument()
  })

  it('tells the head auditor how many wait for the auditors, counting each question once', async () => {
    const onOpenTab = vi.fn()
    render(<SentBackBanner rows={[row('a1', 'one'), row('a1', 'one', 'mei'), row('b1', 'two')]} forHead onOpenTab={onOpenTab} />)
    expect(screen.getByText('2 questions sent back, waiting for the auditors')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open the Sent back tab' }))
    expect(onOpenTab).toHaveBeenCalledTimes(1)
  })

  it('shows nothing when no question is open', () => {
    const { container } = render(<SentBackBanner rows={[]} forHead={false} onOpenTab={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('the notes on a question sent back', () => {
  const at = (r: SendBackRow, id: string, sentAt: string, answeredAt: string | null = null): SendBackRow => ({ ...r, id, sentAt, answeredAt })

  it('shows the head auditor’s note and the day', () => {
    render(<SentBackNote rows={[row('a1', 'Check the sign-up page')]} />)
    expect(screen.getByText('Head auditor, 2 Jan 2027:')).toBeInTheDocument()
    expect(screen.getByText('Check the sign-up page')).toBeInTheDocument()
  })

  it('shows every note, newest first, and marks which still wait', () => {
    render(<SentBackNote rows={[
      at(row('a1', 'First look'), 'n1', '2027-01-01T10:00:00.000Z', '2027-01-01T12:00:00.000Z'),
      at(row('a1', 'Second look'), 'n2', '2027-01-03T10:00:00.000Z'),
    ]} />)
    const items = screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(items[0]).toContain('Second look')
    expect(items[0]).toContain('Waiting for your new answer')
    expect(items[1]).toContain('First look')
    expect(items[1]).toContain('Answered on 1 Jan 2027')
  })

  it('shows nothing without a send-back', () => {
    const { container } = render(<SentBackNote rows={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
