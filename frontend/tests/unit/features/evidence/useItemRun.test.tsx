import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EvidenceApiError } from '../../../../src/features/evidence/api'
import { makeRun } from '../../../../src/features/evidence/testFixtures'
import type { RunView } from '../../../../src/features/evidence/types'
import { useItemRun } from '../../../../src/features/evidence/useItemRun'

const RECONNECT = 'Every test account needs reconnecting. Press Reconnect beside the account, then start the check again.'
const refusal = (status: number, sentence: string) => vi.fn().mockRejectedValue(new EvidenceApiError(status, sentence))
const going = makeRun({ status: 'assessing', finishedAt: null })

/** `after`: the run that the reload finds. */
function open(startRun: () => Promise<unknown>, after: RunView | null = null) {
  const onStarted = vi.fn(async () => hook.rerender({ run: after }))
  const hook = renderHook(({ run }: { run: RunView | null }) => useItemRun({ items: [], run, startRun, onStarted }), { initialProps: { run: null as RunView | null } })
  return { hook, onStarted, start: () => act(async () => hook.result.current.start()) }
}

describe('useItemRun: a refused start', () => {
  it.each([
    [409, RECONNECT],
    [409, 'The head auditor is signing in a test account. Try again once they have finished.'],
    [429, "You have reached this project's limit for today."],
  ])('says why nothing started (%i: %s)', async (status, sentence) => {
    const { hook, onStarted, start } = open(refusal(status, sentence))
    await start()
    expect(hook.result.current.message).toBe(sentence)
    expect(hook.result.current.busy).toBe(false)
    expect(onStarted).toHaveBeenCalledTimes(1)
  })

  it('says nothing when another run was going: the page shows that one, and stays quiet once it has ended', async () => {
    const { hook, start } = open(refusal(409, 'A run is already in progress.'), going)
    await start()
    expect(hook.result.current.running).toBe(true)
    expect(hook.result.current.message).toBeNull()
    hook.rerender({ run: makeRun() })
    expect(hook.result.current.message).toBeNull()
  })

  it('forgets the reason with the next start', async () => {
    const startRun = refusal(409, RECONNECT)
    const { hook, start } = open(startRun)
    await start()
    startRun.mockResolvedValue({ run: going })
    await start()
    expect(hook.result.current.message).toBeNull()
  })

  it('tells whether the run was started', async () => {
    const startRun = refusal(409, RECONNECT)
    const { hook } = open(startRun)
    const start = async () => {
      let isStarted: boolean | null = null
      await act(async () => {
        isStarted = await hook.result.current.start()
      })
      return isStarted
    }
    expect(await start()).toBe(false)
    startRun.mockResolvedValue({ run: going })
    expect(await start()).toBe(true)
  })
})
