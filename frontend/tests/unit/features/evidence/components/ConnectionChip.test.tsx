import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ConnectionChip from '../../../../../src/features/evidence/components/ConnectionChip'
import { makeAccount } from '../../../../../src/features/evidence/testFixtures'
import type { TestAccountView } from '../../../../../src/features/evidence/types'

const show = (over: Partial<TestAccountView>) => render(<ConnectionChip account={makeAccount(over)} />)

describe('ConnectionChip', () => {
  it('says that an account is connected, and when that was last seen', () => {
    show({ connection: 'connected', connectionCheckedAt: '2026-12-26T09:00:00.000Z' })
    expect(screen.getByText('Connected · checked 26 Dec').className).toMatch(/emerald-/)
  })

  it('leaves the day out when it was never written down', () => {
    show({ connection: 'connected', connectionCheckedAt: null })
    expect(screen.getByText('Connected')).toBeInTheDocument()
  })

  it('says "Not connected", in grey: nothing is wrong yet', () => {
    show({ connection: 'not_connected', connectionCheckedAt: null })
    expect(screen.getByText('Not connected').className).toMatch(/slate-/)
  })

  it('says "Needs reconnect", in amber, without the day of the last good check', () => {
    show({ connection: 'needs_reconnect', connectionCheckedAt: '2026-12-20T09:00:00.000Z' })
    expect(screen.getByText('Needs reconnect').className).toMatch(/amber-/)
    expect(screen.queryByText(/20 Dec/)).not.toBeInTheDocument()
  })

  it('says "Not connected" while a server that is being updated does not tell yet', () => {
    show({ connection: undefined, connectionCheckedAt: undefined })
    expect(screen.getByText('Not connected')).toBeInTheDocument()
  })
})
