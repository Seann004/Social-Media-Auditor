import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchOverview: vi.fn().mockResolvedValue([]),
}))

import GuidelinesPage from '../../../../../src/features/guidelines/pages/GuidelinesPage'
import { useStore } from '../../../../../src/store/useStore'

const guideline = (id: string, name: string, categories: string[]) => ({
  id, name, shortName: id, version: '1.0', description: 'About', source: 'Regulator', categories, itemCount: 0, lastUpdated: '',
})
const item = (id: string, guidelineId: string, category: string, text: string) => ({
  id, guidelineId, category, text, severity: 'major' as const,
})

// One guideline made by the AI (one level per section) and one imported from Excel (section > subsection).
const AI = guideline('G1', 'Children Code AI', ['1. Best interests of the child', '7. Default settings'])
const EXCEL = guideline('G2', 'Children Code Excel', ['Accounts > Default settings'])
const ITEMS = [
  item('a', 'G1', '1. Best interests of the child', 'Are the best interests considered?'),
  item('b', 'G1', '1. Best interests of the child', 'Is the service designed around children?'),
  item('c', 'G1', '7. Default settings', 'Are settings high privacy by default?'),
  item('d', 'G2', 'Accounts > Default settings', 'Is the profile private by default?'),
]
const check = (text: string) => new RegExp(`${text.replace(/[?.]/g, '\\$&')}$`)

function renderLibrary() {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role: 'head_auditor', initials: 'U', color: '' }],
    guidelines: [AI, EXCEL],
    checklistItems: ITEMS,
    loading: false,
  } as never)
  render(
    <MemoryRouter initialEntries={['/guidelines']}>
      <Routes><Route path="/guidelines" element={<GuidelinesPage />} /></Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

describe('one-level sections in the guideline library', () => {
  it('shows an AI checklist\'s sections as rows, with no repeated title and no second number', async () => {
    const user = renderLibrary()
    await user.click(screen.getByText('Children Code AI'))

    expect(await screen.findByRole('button', { name: /^1\. Best interests of the child/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^7\. Default settings/ })).toBeInTheDocument()
    expect(screen.queryByText(/1\.1 1\. Best interests of the child/)).toBeNull()
    expect(screen.queryByText(/2\. 7\. Default settings/)).toBeNull()
  })

  it('opens a row to show its checks and closes it again', async () => {
    const user = renderLibrary()
    await user.click(screen.getByText('Children Code AI'))
    const row = await screen.findByRole('button', { name: /^7\. Default settings/ })
    expect(screen.queryByText(check('Are settings high privacy by default?'))).toBeNull()

    await user.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText(check('Are settings high privacy by default?'))).toBeInTheDocument()

    await user.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(screen.queryByText(check('Are settings high privacy by default?'))).toBeNull())
  })

  it('shows a two-level guideline as before: a section title over numbered rows', async () => {
    const user = renderLibrary()
    await user.click(screen.getByText('Children Code Excel'))

    expect(await screen.findByText('1. Accounts')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^1\.1 Default settings/ }))
    expect(await screen.findByText(check('Is the profile private by default?'))).toBeInTheDocument()
  })

  it('opens the one-level row that holds a search match and hides the other checks', async () => {
    const user = renderLibrary()
    await user.type(screen.getByPlaceholderText(/Search frameworks/), 'high privacy')

    expect(await screen.findByText(check('Are settings high privacy by default?'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^7\. Default settings/ })).toBeInTheDocument()
    expect(screen.queryByText(check('Are the best interests considered?'))).toBeNull()
    expect(screen.queryByText(check('Is the service designed around children?'))).toBeNull()
  })
})
