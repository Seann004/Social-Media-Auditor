import { describe, expect, it } from 'vitest'
import { makeItemPlace } from '../../../../src/features/evidence/testFixtures'
import type { ChecklistItem } from '../../../../src/types'
import {
  APP_STEPS_PER_CHECK,
  MAX_APP_ITEMS,
  OUTCOME_LABEL,
  accountsLine,
  appRunBlocker,
  currentItemLabel,
  groupPickItems,
  isAppSetupComplete,
  needsReconnecting,
  pickNote,
  toPickItems,
  usesAccounts,
} from '../../../../src/features/evidence/appState'
import { makeAccount, makeAppSetup, makeRun } from '../../../../src/features/evidence/testFixtures'

const item = (over: Partial<ChecklistItem>): ChecklistItem => ({
  id: 'i1',
  guidelineId: 'g1',
  category: 'Privacy',
  text: 'Profiles are private by default',
  severity: 'high',
  ...over,
})

const connected = makeAccount()
const notConnected = makeAccount({ id: 'a2', connection: 'not_connected', connectionCheckedAt: null })
const signedOut = makeAccount({ id: 'a3', connection: 'needs_reconnect' })

const ready = { hasApp: true, accounts: [connected], picked: 1, secretKeyConfigured: true, locked: false, running: false }

describe('pick items', () => {
  it('toPickItems uses itemName, falling back to text', () => {
    const picks = toPickItems([item({ id: 'a', itemName: 'Private profiles' }), item({ id: 'b' })])
    expect(picks).toEqual([
      { id: 'a', guidelineId: 'g1', category: 'Privacy', label: 'Private profiles' },
      { id: 'b', guidelineId: 'g1', category: 'Privacy', label: 'Profiles are private by default' },
    ])
  })

  it('toPickItems carries the item code and a known severity for the picker', () => {
    const [coded, plain] = toPickItems([item({ id: 'a', itemCode: 'P-1', severity: 'critical' }), item({ id: 'b', itemCode: '' })])
    expect(coded).toMatchObject({ code: 'P-1', severity: 'critical' })
    expect(plain.code).toBeUndefined()
    expect(plain.severity).toBeUndefined() // 'high' is not a severity the app knows
  })

  it('groups the same category name in two guidelines separately', () => {
    const groups = groupPickItems(
      toPickItems([item({ id: 'a' }), item({ id: 'b', guidelineId: 'g2' }), item({ id: 'c', category: 'Safety' }), item({ id: 'd' })]),
    )
    expect(groups.map((g) => [g.key, g.category, g.items.map((i) => i.id)])).toEqual([
      ['g1__Privacy', 'Privacy', ['a', 'd']],
      ['g2__Privacy', 'Privacy', ['b']],
      ['g1__Safety', 'Safety', ['c']],
    ])
  })
})

describe('appRunBlocker', () => {
  it.each([
    [{ locked: true }, 'This audit is locked, so no runs can start.'],
    [{ running: true }, 'A run is already in progress.'],
    [{ secretKeyConfigured: false }, "Checking inside the app isn't set up on the server yet."],
    [{ hasApp: false }, 'Ask the head auditor to save the app address.'],
    [{ accounts: [] }, 'Ask the head auditor to add a test account.'],
    [{ accounts: [signedOut] }, 'Ask the head auditor to reconnect a test account.'],
    [{ accounts: [signedOut, connected] }, null],
    // A check signs an account in with its password by itself.
    [{ accounts: [signedOut, notConnected] }, null],
    [{ picked: 0 }, 'Pick at least one item.'],
    [{ picked: 6 }, 'Pick at most 5 items.'],
    [{}, null],
    [{ picked: 5 }, null],
  ])('appRunBlocker %j is %s', (over, expected) => {
    expect(appRunBlocker({ ...ready, ...over })).toBe(expected)
  })

  it('gives the earliest sentence when several apply (locked before running before the rest)', () => {
    const all = { hasApp: false, accounts: [], picked: 0, secretKeyConfigured: false, locked: true, running: true }
    expect(appRunBlocker(all)).toBe('This audit is locked, so no runs can start.')
    expect(appRunBlocker({ ...all, locked: false })).toBe('A run is already in progress.')
    expect(appRunBlocker({ ...all, locked: false, running: false })).toBe("Checking inside the app isn't set up on the server yet.")
    expect(appRunBlocker({ ...all, locked: false, running: false, secretKeyConfigured: true })).toBe('Ask the head auditor to save the app address.')
  })
})

describe('isAppSetupComplete', () => {
  it('needs an address, a connected account and the server key', () => {
    expect(isAppSetupComplete(makeAppSetup())).toBe(true)
    expect(isAppSetupComplete(makeAppSetup({ accounts: [signedOut, connected] }))).toBe(true)
    expect(isAppSetupComplete(makeAppSetup({ app: null }))).toBe(false)
    expect(isAppSetupComplete(makeAppSetup({ accounts: [] }))).toBe(false)
    expect(isAppSetupComplete(makeAppSetup({ accounts: [notConnected, signedOut] }))).toBe(false)
    expect(isAppSetupComplete(makeAppSetup({ secretKeyConfigured: false }))).toBe(false)
  })
})

describe('needsReconnecting', () => {
  it('is only so when no account is connected and one was signed out', () => {
    expect(needsReconnecting(makeAppSetup({ accounts: [signedOut] }))).toBe(true)
    expect(needsReconnecting(makeAppSetup({ accounts: [signedOut, notConnected] }))).toBe(true)
    expect(needsReconnecting(makeAppSetup({ accounts: [signedOut, connected] }))).toBe(false)
    expect(needsReconnecting(makeAppSetup({ accounts: [notConnected] }))).toBe(false)
    expect(needsReconnecting(makeAppSetup({ accounts: [] }))).toBe(false)
  })
})

describe('accountsLine', () => {
  it.each([
    ['1 account connected', [connected]],
    ['2 accounts connected', [connected, connected]],
    ['1 account connected · 1 needs reconnecting', [connected, signedOut]],
    ['1 account connected · 2 need reconnecting', [signedOut, signedOut, connected]],
    ['1 account needs reconnecting', [signedOut]],
    ['2 accounts not connected', [notConnected, notConnected]],
    ['1 account connected · 1 needs reconnecting · 1 not connected', [notConnected, connected, signedOut]],
    ['0 accounts connected', []],
  ])('says "%s"', (line, accounts) => {
    expect(accountsLine(accounts)).toBe(line)
  })
})

describe('usesAccounts', () => {
  it('is so for a check in the app, and not for saved steps judged again or a check of code or pages', () => {
    expect(usesAccounts(makeRun({ source: 'app' }))).toBe(true)
    expect(usesAccounts(makeRun({ source: 'app', capturedInRunId: 'an-earlier-run' }))).toBe(false)
    expect(usesAccounts(makeRun({ source: 'repo' }))).toBe(false)
    expect(usesAccounts(makeRun({ source: 'pages' }))).toBe(false)
  })
})

describe('constants', () => {
  it('mirrors the backend step limit and outcome labels', () => {
    expect(MAX_APP_ITEMS).toBe(5)
    expect(APP_STEPS_PER_CHECK).toBe(15)
    expect(OUTCOME_LABEL).toEqual({ done: 'Done', refused: 'Refused', failed: 'Failed', blocked: 'Stopped' })
  })
})

describe('currentItemLabel', () => {
  const picks = toPickItems([item({ id: 'a', itemName: 'Private profiles' })])
  it('names the item being checked, null when none', () => {
    expect(currentItemLabel(makeRun({ currentItemId: 'a' }), picks)).toBe('Private profiles')
    expect(currentItemLabel(makeRun({ currentItemId: null }), picks)).toBeNull()
    expect(currentItemLabel(makeRun({ currentItemId: 'gone' }), picks)).toBeNull()
  })
})

describe('pickNote', () => {
  const LOCK = "Needs the company's own documents. Answer it by hand."
  it.each([
    ['an item that is not sorted yet', undefined, { canPick: true, isLocked: false, note: null }],
    ['an item with everything it needs', makeItemPlace(), { canPick: true, isLocked: false, note: null }],
    ['a locked item', makeItemPlace({ group: 'documents', lock: LOCK }), { canPick: false, isLocked: true, note: LOCK }],
    ['one thing missing', makeItemPlace({ missing: ["an adult's account"] }), { canPick: false, isLocked: false, note: "Needs an adult's account" }],
    ['three things missing', makeItemPlace({ missing: ['a', 'b', 'c'] }), { canPick: false, isLocked: false, note: 'Needs a, b and c' }],
    ["the platform's word only", makeItemPlace({ group: 'word' }), { canPick: true, isLocked: false, note: "Only the platform's own word can answer this." }],
  ])('%s', (_what, place, expected) => {
    expect(pickNote(place)).toEqual(expected)
  })
})
