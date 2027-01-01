import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SendBackForm from '../../../../../src/features/sendBack/components/SendBackForm'
import SendBackBar from '../../../../../src/features/sendBack/components/SendBackBar'
import SentBackList from '../../../../../src/features/sendBack/components/SentBackList'
import type { SendBackRow } from '../../../../../src/features/sendBack/types'

const row = (itemId: string, userId: string, note: string, answeredAt: string | null = null): SendBackRow => ({
  id: `${itemId}-${userId}-${note}`, projectId: 'p1', itemId, userId, sentBy: 'head', note, sentAt: '2027-01-02T10:00:00.000Z', answeredAt,
})

describe('marking a question to send back', () => {
  it('opens a note box with a count, and marks the question with the note', async () => {
    const onMark = vi.fn()
    render(<SendBackForm marked={undefined} onMark={onMark} onUnmark={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send back to the auditor' }))
    const box = screen.getByRole('textbox', { name: 'Note for the auditor' })
    await userEvent.type(box, 'Check the sign-up page')
    expect(screen.getByText('22/1000')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add to send-back' }))
    expect(onMark).toHaveBeenCalledWith('Check the sign-up page')
  })

  it('can’t mark with an empty note', async () => {
    render(<SendBackForm marked={undefined} onMark={vi.fn()} onUnmark={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send back to the auditor' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note for the auditor' }), '   ')
    expect(screen.getByRole('button', { name: 'Add to send-back' })).toBeDisabled()
  })

  it('can’t mark with a note over 1,000 characters, and says so', async () => {
    render(<SendBackForm marked={undefined} onMark={vi.fn()} onUnmark={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send back to the auditor' }))
    const box = screen.getByRole('textbox', { name: 'Note for the auditor' })
    await userEvent.click(box)
    await userEvent.paste('x'.repeat(1001))
    expect(screen.getByRole('button', { name: 'Add to send-back' })).toBeDisabled()
    expect(screen.getByText('1001/1000')).toHaveClass('text-rose-600')
  })

  it('shows a marked question’s note, and can take the mark off', async () => {
    const onUnmark = vi.fn()
    render(<SendBackForm marked="Check the sign-up page" onMark={vi.fn()} onUnmark={onUnmark} />)
    expect(screen.getByText(/Will be sent back: Check the sign-up page/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onUnmark).toHaveBeenCalled()
  })

  it('closes the note box on Cancel without marking', async () => {
    const onMark = vi.fn()
    render(<SendBackForm marked={undefined} onMark={onMark} onUnmark={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send back to the auditor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(onMark).not.toHaveBeenCalled()
  })
})

describe('the send-back bar', () => {
  it('counts the marked questions, sends them, and clears them', async () => {
    const onSend = vi.fn()
    const onClear = vi.fn()
    render(<SendBackBar count={2} sending={false} error={null} onSend={onSend} onClear={onClear} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send back 2 questions' }))
    expect(onSend).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(onClear).toHaveBeenCalled()
  })

  it('names one question', () => {
    render(<SendBackBar count={1} sending={false} error={null} onSend={vi.fn()} onClear={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Send back 1 question' })).toBeInTheDocument()
  })

  it('shows nothing when nothing is marked', () => {
    const { container } = render(<SendBackBar count={0} sending={false} error={null} onSend={vi.fn()} onClear={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows a failed send in red and keeps the button', () => {
    render(<SendBackBar count={2} sending={false} error="Bea hasn't submitted their part yet." onSend={vi.fn()} onClear={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent("Bea hasn't submitted their part yet.")
    expect(screen.getByRole('button', { name: 'Send back 2 questions' })).toBeEnabled()
  })

  it('can’t be pressed twice while sending', () => {
    render(<SendBackBar count={2} sending error={null} onSend={vi.fn()} onClear={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Sending/ })).toBeDisabled()
  })
})

describe('the list of questions sent back', () => {
  const textOf = (itemId: string) => `Text of ${itemId}`
  const nameOf = (userId: string) => (userId === 'ali' ? 'Ali' : 'Mei')

  it('lists each question with who it went to, the note, and whether it is answered again', () => {
    render(<SentBackList rows={[row('a1', 'ali', 'Check the sign-up page'), row('b1', 'mei', 'Which screen?', '2027-01-03T09:00:00.000Z')]} textOf={textOf} nameOf={nameOf} />)
    expect(screen.getByRole('heading', { name: 'Sent back (2)' })).toBeInTheDocument()
    expect(screen.getByText('Text of a1')).toBeInTheDocument()
    expect(screen.getByText('To Ali on 2 Jan 2027: Check the sign-up page')).toBeInTheDocument()
    expect(screen.getByText('Waiting for their new answer')).toBeInTheDocument()
    expect(screen.getByText('Answered again on 3 Jan 2027')).toBeInTheDocument()
  })

  it('shows nothing when no question was sent back', () => {
    const { container } = render(<SentBackList rows={[]} textOf={textOf} nameOf={nameOf} />)
    expect(container).toBeEmptyDOMElement()
  })
})
