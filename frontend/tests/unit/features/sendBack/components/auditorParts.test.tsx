import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SentBackBanner from '../../../../../src/features/sendBack/components/SentBackBanner'
import SentBackNote from '../../../../../src/features/sendBack/components/SentBackNote'
import type { SendBackRow } from '../../../../../src/features/sendBack/types'

const row = (itemId: string, note: string, userId = 'ali'): SendBackRow => ({
  id: `${itemId}-${userId}`, projectId: 'p1', itemId, userId, sentBy: 'h', note, sentAt: '2027-01-02T10:00:00.000Z', answeredAt: null,
})
const textOf = (itemId: string) => `Text of ${itemId}`

describe('the banner for questions sent back', () => {
  it('tells the auditor how many came back, and lists them to go to', async () => {
    const onGoTo = vi.fn()
    render(<SentBackBanner rows={[row('a1', 'one'), row('b1', 'two')]} forHead={false} textOf={textOf} onGoTo={onGoTo} />)
    expect(screen.getByText('The head auditor sent back 2 questions')).toBeInTheDocument()
    expect(screen.queryByText('Text of a1')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Show them' }))
    expect(screen.getByText('Text of a1')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Go to' })[1])
    expect(onGoTo).toHaveBeenCalledWith('b1')
    await userEvent.click(screen.getByRole('button', { name: 'Hide them' }))
    expect(screen.queryByText('Text of a1')).toBeNull()
  })

  it('names one question', () => {
    render(<SentBackBanner rows={[row('a1', 'one')]} forHead={false} textOf={textOf} onGoTo={vi.fn()} />)
    expect(screen.getByText('The head auditor sent back 1 question')).toBeInTheDocument()
  })

  it('tells the head auditor how many wait for the auditors, counting each question once', () => {
    render(<SentBackBanner rows={[row('a1', 'one'), row('a1', 'one', 'mei'), row('b1', 'two')]} forHead textOf={textOf} onGoTo={vi.fn()} />)
    expect(screen.getByText('2 questions sent back, waiting for the auditors')).toBeInTheDocument()
  })

  it('shows nothing when no question is open', () => {
    const { container } = render(<SentBackBanner rows={[]} forHead={false} textOf={textOf} onGoTo={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('the note on a question sent back', () => {
  it('shows the head auditor’s note and the day', () => {
    render(<SentBackNote rows={[row('a1', 'Check the sign-up page')]} />)
    expect(screen.getByText('Head auditor, 2 Jan 2027:')).toBeInTheDocument()
    expect(screen.getByText('Check the sign-up page')).toBeInTheDocument()
  })

  it('shows nothing without an open send-back', () => {
    const { container } = render(<SentBackNote rows={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
