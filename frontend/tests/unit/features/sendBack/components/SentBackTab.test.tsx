import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SentBackTab from '../../../../../src/features/sendBack/components/SentBackTab'
import type { SendBackRow } from '../../../../../src/features/sendBack/types'

const row = (id: string, itemId: string, userId: string, note: string, sentAt: string, answeredAt: string | null = null): SendBackRow => ({
  id, projectId: 'p1', itemId, userId, sentBy: 'head', note, sentAt, answeredAt,
})
const DAY1 = '2027-01-01T10:00:00.000Z'
const DAY2 = '2027-01-02T10:00:00.000Z'
const DAY3 = '2027-01-03T10:00:00.000Z'
const ROWS = [
  row('1', 'q1', 'ali', 'Check the sign-up page', DAY1),
  row('2', 'q1', 'ali', 'Also the age screen', DAY2),
  row('3', 'q2', 'mei', 'Which screen?', DAY1, DAY3),
]
const props = {
  textOf: (itemId: string) => `Text of ${itemId}`,
  sectionOf: (itemId: string) => `Section of ${itemId}`,
  nameOf: (userId: string) => (userId === 'ali' ? 'Ali' : 'Mei'),
  answerOf: (itemId: string, userId: string) => (itemId === 'q1' && userId === 'ali' ? 'Yes' : null),
}
const cards = () => screen.getAllByRole('article')

describe('the Sent back tab', () => {
  it('shows the questions still waiting, with every note newest first and its state', () => {
    render(<SentBackTab rows={ROWS} forHead={false} {...props} onGoTo={vi.fn()} />)
    expect(cards()).toHaveLength(1)
    const card = cards()[0]
    expect(within(card).getByText('Text of q1')).toBeInTheDocument()
    expect(within(card).getByText('Section of q1')).toBeInTheDocument()
    const notes = within(card).getAllByRole('listitem').map((li) => li.textContent)
    expect(notes[0]).toContain('Also the age screen')
    expect(notes[1]).toContain('Check the sign-up page')
    expect(within(card).getAllByText('Waiting for a new answer')).toHaveLength(2)
    expect(within(card).getByText('Your answer: Yes')).toBeInTheDocument()
  })

  it('shows answered questions too under All, with the day they were answered', async () => {
    render(<SentBackTab rows={ROWS} forHead={false} {...props} onGoTo={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'All (2)' }))
    expect(cards()).toHaveLength(2)
    expect(screen.getByText('Answered again on 3 Jan 2027')).toBeInTheDocument()
    expect(within(cards()[1]).getByText('No answer yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Waiting (1)' }))
    expect(cards()).toHaveLength(1)
  })

  it('tells the head auditor who each note went to, and each auditor’s answer', async () => {
    render(<SentBackTab rows={ROWS} forHead {...props} onGoTo={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'All (2)' }))
    expect(screen.getAllByText(/^To Ali, /)).toHaveLength(2)
    expect(screen.getByText(/^To Mei, /)).toBeInTheDocument()
    expect(screen.getByText('Ali’s answer: Yes')).toBeInTheDocument()
    expect(screen.getByText('Mei’s answer: none yet')).toBeInTheDocument()
  })

  it('does not name the auditor to themselves', () => {
    render(<SentBackTab rows={ROWS} forHead={false} {...props} onGoTo={vi.fn()} />)
    expect(screen.queryByText(/^To Ali/)).toBeNull()
  })

  it('opens a question from its card', async () => {
    const onGoTo = vi.fn()
    render(<SentBackTab rows={ROWS} forHead={false} {...props} onGoTo={onGoTo} />)
    await userEvent.click(screen.getByRole('button', { name: 'Go to the question' }))
    expect(onGoTo).toHaveBeenCalledWith('q1')
  })

  it('starts on All when nothing waits any more', () => {
    render(<SentBackTab rows={[ROWS[2]]} forHead={false} {...props} onGoTo={vi.fn()} />)
    expect(cards()).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'All (1)' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('says so when nothing was sent back', () => {
    render(<SentBackTab rows={[]} forHead={false} {...props} onGoTo={vi.fn()} />)
    expect(screen.getByText('Nothing has been sent back in this audit.')).toBeInTheDocument()
  })
})
