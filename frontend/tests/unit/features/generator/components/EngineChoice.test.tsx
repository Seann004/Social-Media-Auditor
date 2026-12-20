import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import EngineChoice from '../../../../../src/features/generator/components/EngineChoice'

describe('EngineChoice', () => {
  it('has Quick draft chosen, and lets Full document be picked', async () => {
    const onChange = vi.fn()
    render(<EngineChoice value="quick" onChange={onChange} fullAvailable />)
    expect(screen.getByRole('radiogroup', { name: 'AI engine' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Quick draft/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Full document/ })).not.toBeChecked()
    expect(screen.getByText('Reads the whole PDF · every requirement')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /Full document/ }))
    expect(onChange).toHaveBeenCalledWith('full')
  })

  it('disables Full document with the reason when Claude is not set up', async () => {
    const onChange = vi.fn()
    render(<EngineChoice value="quick" onChange={onChange} fullAvailable={false} />)
    expect(screen.getByRole('radio', { name: /Full document/ })).toBeDisabled()
    expect(screen.getByText('Claude is not set up on the server.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /Full document/ }))
    expect(onChange).not.toHaveBeenCalled()
  })
})
