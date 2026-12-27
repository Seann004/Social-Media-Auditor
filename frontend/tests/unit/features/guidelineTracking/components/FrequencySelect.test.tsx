import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import FrequencySelect from '../../../../../src/features/guidelineTracking/components/FrequencySelect'

const LABEL = 'How often Children Code is checked'
const select = () => screen.getByRole('combobox', { name: LABEL })

describe('FrequencySelect', () => {
  it('saves another choice at once', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined)
    render(<FrequencySelect label={LABEL} value="weekly" disabledReason={null} onChange={onChange} />)
    expect(select()).toHaveDisplayValue('Every week')
    await userEvent.selectOptions(select(), 'Every day')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('daily')
  })

  it('shows the new choice and waits while it is saved', async () => {
    render(<FrequencySelect label={LABEL} value="weekly" disabledReason={null} onChange={() => new Promise(() => {})} />)
    await userEvent.selectOptions(select(), 'Every month')
    expect(select()).toHaveDisplayValue('Every month')
    expect(select()).toBeDisabled()
  })

  it('keeps showing the saved choice while the page still loads it', async () => {
    const props = { label: LABEL, disabledReason: null, onChange: vi.fn().mockResolvedValue(undefined) }
    const { rerender } = render(<FrequencySelect {...props} value="weekly" />)
    await userEvent.selectOptions(select(), 'Every day')
    await waitFor(() => expect(select()).toBeEnabled())
    expect(select()).toHaveDisplayValue('Every day')
    rerender(<FrequencySelect {...props} value="daily" />)
    rerender(<FrequencySelect {...props} value="monthly" />)
    expect(select()).toHaveDisplayValue('Every month')
  })

  it('goes back to the old choice and says why when saving fails', async () => {
    render(<FrequencySelect label={LABEL} value="weekly" disabledReason={null} onChange={vi.fn().mockRejectedValue(new Error('This guideline is being checked right now.'))} />)
    await userEvent.selectOptions(select(), 'Every day')
    expect(await screen.findByRole('alert')).toHaveTextContent('This guideline is being checked right now.')
    await waitFor(() => expect(select()).toHaveDisplayValue('Every week'))
    expect(select()).toBeEnabled()
  })

  it('is off during a check, and says why', () => {
    render(<FrequencySelect label={LABEL} value="weekly" disabledReason="Wait until the check is finished." onChange={vi.fn()} />)
    expect(select()).toBeDisabled()
    expect(select()).toHaveAttribute('title', 'Wait until the check is finished.')
  })
})
