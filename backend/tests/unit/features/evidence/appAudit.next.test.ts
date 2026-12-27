import { describe, expect, it } from 'vitest'
import { auditStateOf, nextMove, withReconnected, type AuditMove, type AuditState, type NextMoveInput } from '../../../../src/features/evidence/appAuditPlan.js'
import { AUDIT_MAX_CUT_OFF, AUDIT_MAX_NEXT_DAYS, AUDIT_MAX_VISITS, WAIT_FOR_SCREENS_MS } from '../../../../src/features/evidence/config.js'

/** What an audit does next, from what is stored alone. */

const NOW = Date.parse('2026-12-27T08:00:00.000Z')
const HOUR = 3_600_000
const at = (ms: number): string => new Date(NOW + ms).toISOString()

const EMPTY = auditStateOf({ jobState: null })
const BOT_CHECK = { why: 'Teen 15: The page is a bot check or an access block.', for: 'audit' as const, at: at(-HOUR), until: null }
const untilLater = (ms: number) => ({ why: 'Teen 15: The app says this test account reached its daily time limit.', for: 'day' as const, at: at(-HOUR), until: at(ms) })

interface Now extends Partial<Omit<NextMoveInput, 'state' | 'stored' | 'notVisited'>> {
  stored?: string[]
  notVisited?: string[]
  state?: Partial<AuditState>
}

/** The next move of an audit of the items a, b and c with two connected accounts. */
const next = ({ stored = [], notVisited = [], state = {}, ...over }: Now = {}): AuditMove =>
  nextMove({ itemIds: ['a', 'b', 'c'], stored: new Set(stored), notVisited: new Set(notVisited), state: { ...EMPTY, ...state }, accounts: ['teen', 'adult'], isSigningIn: false, now: NOW, ...over })

/** Every item is read, and none is settled. */
const READ = { waiting: ['a', 'b', 'c'] }

describe('nextMove', () => {
  it.each<[string, Now, AuditMove]>([
    ['reads the first item at the start', {}, { kind: 'read', itemId: 'a' }],
    ['reads every item before the first visit', { stored: ['a'], state: { waiting: ['b'] } }, { kind: 'read', itemId: 'c' }],
    ['reads an item again that was never stored nor kept waiting', { stored: ['b', 'c'] }, { kind: 'read', itemId: 'a' }],
    ['then visits the waiting items in the order of the checklist', { stored: ['a'], state: { waiting: ['c', 'b'] } }, { kind: 'visit', itemId: 'b' }],
    ['stores an item that no visit could show', { state: READ, notVisited: ['a'] }, { kind: 'store', itemId: 'a' }],
    // A stop or a limit that comes during the visits then loses nothing that was found out already.
    ['stores all of those before the first visit', { state: READ, notVisited: ['c'] }, { kind: 'store', itemId: 'c' }],
    ['visits an item again whose visit was cut off', { state: { ...READ, visits: { a: AUDIT_MAX_VISITS - 1 } } }, { kind: 'visit', itemId: 'a' }],
    ['stores one after its last visit', { state: { ...READ, visits: { a: AUDIT_MAX_VISITS } } }, { kind: 'store', itemId: 'a' }],
    ['visits on after two visits in a row during which the server stopped', { state: { ...READ, cutOff: AUDIT_MAX_CUT_OFF - 1 } }, { kind: 'visit', itemId: 'a' }],
    ['opens the app no more after the third', { state: { ...READ, cutOff: AUDIT_MAX_CUT_OFF } }, { kind: 'store', itemId: 'a' }],
    ['still reads every item then', { state: { waiting: ['a'], cutOff: AUDIT_MAX_CUT_OFF } }, { kind: 'read', itemId: 'b' }],
    ['ends when every item is stored', { stored: ['a', 'b', 'c'] }, { kind: 'end' }],
    ['ends too when an item had to be left', { stored: ['a', 'b'], state: { unchecked: ['c'] } }, { kind: 'end' }],
    ['leaves out an item that was taken off the checklist', { itemIds: ['a', 'b'], stored: ['a', 'b'], state: { waiting: ['c'] } }, { kind: 'end' }],
  ])('%s', (_what, input, move) => {
    expect(next(input)).toEqual(move)
  })

  it.each<[string, Now, AuditMove]>([
    ['goes on with the other account when the app stopped one', { state: { ...READ, setAside: { teen: BOT_CHECK } } }, { kind: 'visit', itemId: 'a' }],
    ['stores the rest when the app stopped both', { state: { ...READ, setAside: { teen: BOT_CHECK, adult: BOT_CHECK } } }, { kind: 'store', itemId: 'a' }],
    ['stores the rest when no account is connected', { accounts: [], state: READ }, { kind: 'store', itemId: 'a' }],
    ["waits for the account that can be used again first", { state: { ...READ, setAside: { teen: untilLater(23 * HOUR), adult: untilLater(20 * HOUR) } } }, { kind: 'wait', until: at(20 * HOUR), for: 'account' }],
    ['waits for one of two when the app stopped the other for good', { state: { ...READ, setAside: { teen: BOT_CHECK, adult: untilLater(HOUR) } } }, { kind: 'wait', until: at(HOUR), for: 'account' }],
    ["doesn't wait for an account that isn't connected any more", { accounts: ['teen'], state: { ...READ, setAside: { teen: BOT_CHECK, adult: untilLater(HOUR) } } }, { kind: 'store', itemId: 'a' }],
    ['uses the account again once its time is over', { state: { ...READ, setAside: { teen: BOT_CHECK, adult: untilLater(0) } } }, { kind: 'visit', itemId: 'a' }],
    ['waits no more after the last time', { state: { ...READ, nextDays: AUDIT_MAX_NEXT_DAYS, setAside: { teen: untilLater(HOUR), adult: untilLater(HOUR) } } }, { kind: 'store', itemId: 'a' }],
    ['stores what needs no account before it waits', { notVisited: ['b'], state: { ...READ, setAside: { teen: untilLater(HOUR), adult: untilLater(HOUR) } } }, { kind: 'store', itemId: 'b' }],
    ['waits for no account when the app is opened no more', { state: { ...READ, cutOff: AUDIT_MAX_CUT_OFF, setAside: { teen: untilLater(HOUR), adult: untilLater(HOUR) } } }, { kind: 'store', itemId: 'a' }],
    ['waits for nothing when all is stored', { stored: ['a', 'b', 'c'], state: { setAside: { teen: untilLater(HOUR), adult: untilLater(HOUR) } } }, { kind: 'end' }],
  ])('%s', (_what, input, move) => {
    expect(next(input)).toEqual(move)
  })

  it('waits a moment for a person who is signing the only account in, however often it waited before', () => {
    const state = { ...READ, nextDays: AUDIT_MAX_NEXT_DAYS }
    expect(next({ accounts: [], isSigningIn: true, state })).toEqual({ kind: 'wait', until: at(WAIT_FOR_SCREENS_MS), for: 'person' })
    expect(next({ accounts: ['adult'], isSigningIn: true, state })).toEqual({ kind: 'visit', itemId: 'a' })
    expect(next({ accounts: [], isSigningIn: true, stored: ['a', 'b', 'c'] })).toEqual({ kind: 'end' })
  })
})

describe('withReconnected', () => {
  const state: AuditState = { ...EMPTY, setAside: { teen: BOT_CHECK, adult: untilLater(HOUR) } }
  const teen = (connectionCheckedAt: string | null) => ({ id: 'teen', connectionCheckedAt })

  it('lets an account be used again that a person has signed in since it was set aside', () => {
    // The database writes the same moment its own way.
    const since = at(-HOUR + 1).replace('Z', '+00:00')
    expect(withReconnected(state, [teen(since)]).setAside).toEqual({ adult: untilLater(HOUR) })
  })

  it.each([
    ['last seen signed in before that', at(-HOUR - 1)],
    ['last seen signed in at that very moment', at(-HOUR)],
    ['never seen signed in', null],
  ])('leaves one aside that was %s', (_when, seenAt) => {
    expect(withReconnected(state, [teen(seenAt)])).toEqual(state)
  })

  it('leaves one aside that the project has no more', () => {
    expect(withReconnected(state, [])).toEqual(state)
  })
})

describe('auditStateOf', () => {
  it('gives back what a run has kept', () => {
    const state: AuditState = {
      waiting: ['b'], unsure: ['b'], unchecked: ['c'], visits: { b: 1 }, cutOff: 2, setAside: { teen: BOT_CHECK, adult: untilLater(HOUR) }, connected: ['teen', 'adult'],
      proven: ['a'], nextDays: 1, sittings: 3, answered: 1, filled: 1, ending: 'stopped', reasons: ['No test account is connected.'],
    }
    expect(auditStateOf({ jobState: JSON.parse(JSON.stringify(state)) })).toEqual(state)
  })

  it.each([
    ['nothing was kept', null],
    ['it is something else', { walked: ['teen'] }],
    ['it cannot be read', { waiting: 'b', visits: { b: 'one' } }],
  ])('starts anew when %s', (_what, jobState) => {
    expect(auditStateOf({ jobState })).toEqual(EMPTY)
  })

  it('goes on as usual when it says an end that this version of the server does not know', () => {
    expect(auditStateOf({ jobState: { waiting: ['b'], ending: 'something new' } })).toEqual({ ...EMPTY, waiting: ['b'] })
  })

  it('keeps what an older version of the server had written', () => {
    expect(auditStateOf({ jobState: { waiting: ['b'], visits: { b: 1 } } })).toEqual({ ...EMPTY, waiting: ['b'], visits: { b: 1 } })
  })
})

/**
 * A whole audit of five items without the app: after every move only what is stored is kept, as after a restart. `chance` says
 * what comes of each step.
 */
function playedThrough(chance: () => number) {
  const itemIds = ['a', 'b', 'c', 'd', 'e']
  const notVisited = new Set(['c'])
  let stored: ReadonlySet<string> = new Set()
  let state = EMPTY
  let now = NOW
  let moves = 0
  for (; moves < 100; moves += 1) {
    const move = nextMove({ itemIds, stored, notVisited, state, accounts: ['teen', 'adult'], isSigningIn: false, now })
    if (move.kind === 'end') break
    if (move.kind === 'wait') {
      now = Date.parse(move.until)
      state = { ...state, nextDays: state.nextDays + 1 }
    } else if (move.kind === 'store' || (move.kind === 'read' && chance() < 0.3)) {
      stored = new Set([...stored, move.itemId])
    } else if (move.kind === 'read') {
      state = chance() < 0.1 ? { ...state, unchecked: [...state.unchecked, move.itemId] } : { ...state, waiting: [...state.waiting, move.itemId] }
    } else {
      state = { ...state, visits: { ...state.visits, [move.itemId]: (state.visits[move.itemId] ?? 0) + 1 } }
      const outcome = chance()
      const stopped = chance() < 0.5 ? 'teen' : 'adult'
      if (outcome < 0.4) stored = new Set([...stored, move.itemId])
      else if (outcome < 0.6) state = { ...state, setAside: { ...state.setAside, [stopped]: BOT_CHECK } }
      else if (outcome < 0.8) state = { ...state, setAside: { ...state.setAside, [stopped]: { ...untilLater(0), until: new Date(now + 24 * HOUR).toISOString() } } }
    }
    state = auditStateOf({ jobState: JSON.parse(JSON.stringify(state)) })
  }
  return { itemIds, stored, state, moves }
}

describe('an audit played through', () => {
  it('ends with every item stored or left with a reason, whatever comes in between', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      let value = seed
      // A small fixed sequence of numbers for each seed, so that a failure can be repeated.
      const chance = (): number => {
        value = (value * 48_271) % 2_147_483_647
        return value / 2_147_483_647
      }
      const { itemIds, stored, state, moves } = playedThrough(chance)
      const open = itemIds.filter((id) => !stored.has(id) && !state.unchecked.includes(id))
      expect({ seed, open, isOver: moves < 100 }).toEqual({ seed, open: [], isOver: true })
      expect(Math.max(0, ...Object.values(state.visits))).toBeLessThanOrEqual(AUDIT_MAX_VISITS)
      expect(state.nextDays).toBeLessThanOrEqual(AUDIT_MAX_NEXT_DAYS)
    }
  })
})
