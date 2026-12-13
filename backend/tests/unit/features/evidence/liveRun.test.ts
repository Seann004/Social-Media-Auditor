import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  endWait,
  liveRunOf,
  liveState,
  mayWait,
  noteInput,
  noteWatched,
  registerLiveRun,
  removeLiveRun,
  resetLiveRuns,
  startWait,
} from '../../../../src/features/evidence/liveRun.js'

const FIVE_MINUTES = 300_000

function register(runId = 'run-1') {
  const allowProviders = vi.fn()
  registerLiveRun({ runId, projectId: 'p-1', session: () => null, allowProviders })
  return allowProviders
}

afterEach(() => resetLiveRuns())

describe('live-run register', () => {
  it('registers a run and finds it; an unknown run is null', () => {
    register()
    expect(liveRunOf('run-1')).toMatchObject({ runId: 'run-1', projectId: 'p-1', wait: null })
    expect(liveRunOf('nope')).toBeNull()
  })

  it('startWait turns the provider allowance on and endWait turns it off', () => {
    const allow = register()
    startWait('run-1', 'The page asks to prove the visitor is human.', FIVE_MINUTES, 0)
    endWait('run-1')
    expect(allow.mock.calls.map((c) => c[0])).toEqual([true, false])
  })

  it('liveState reports the reason and the whole seconds left', () => {
    register()
    expect(liveState('run-1', 0)).toEqual({ waiting: null })
    startWait('run-1', 'The page asks for a captcha.', FIVE_MINUTES, 0)
    expect(liveState('run-1', 61_500)).toEqual({ waiting: { reason: 'The page asks for a captcha.', secondsLeft: 238 } })
  })

  it('endWait reports watched and touched', () => {
    register()
    startWait('run-1', 'r', FIVE_MINUTES, 0)
    noteWatched('run-1')
    noteInput('run-1')
    expect(endWait('run-1')).toEqual({ watched: true, touched: true })
    expect(liveRunOf('run-1')?.wait).toBeNull()
  })

  it('notes nothing when no wait is open', () => {
    register()
    noteWatched('run-1')
    noteInput('run-1')
    startWait('run-1', 'r', FIVE_MINUTES, 0)
    expect(endWait('run-1')).toEqual({ watched: false, touched: false })
  })

  it('an unwatched wait turns later waits off; a watched one does not', () => {
    register('watched')
    startWait('watched', 'r', FIVE_MINUTES, 0)
    noteWatched('watched')
    endWait('watched')
    expect(mayWait('watched')).toBe(true)

    register('alone')
    startWait('alone', 'r', FIVE_MINUTES, 0)
    endWait('alone')
    expect(mayWait('alone')).toBe(false)
  })

  it('a check that cleared by itself with nobody watching leaves later waits on', () => {
    register('cleared')
    startWait('cleared', 'r', FIVE_MINUTES, 0)
    endWait('cleared', { cleared: true })
    expect(mayWait('cleared')).toBe(true)

    register('ran-out')
    startWait('ran-out', 'r', FIVE_MINUTES, 0)
    endWait('ran-out', { cleared: false })
    expect(mayWait('ran-out')).toBe(false)
  })

  it('mayWait is true for a run that is not registered', () => {
    expect(mayWait('never-registered')).toBe(true)
  })

  it('removeLiveRun forgets the run and turns the allowance off', () => {
    const allow = register()
    startWait('run-1', 'r', FIVE_MINUTES, 0)
    removeLiveRun('run-1')
    expect(liveRunOf('run-1')).toBeNull()
    expect(allow.mock.calls.at(-1)?.[0]).toBe(false)
  })
})
