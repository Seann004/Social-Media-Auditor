import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPasswordGate, mayTypePassword, type PasswordGate } from '../../../../src/features/evidence/appConnection.js'
import type { AppRepository } from '../../../../src/features/evidence/appRepository.js'
import type { TestAccount } from '../../../../src/features/evidence/appTypes.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'

/** A saved password is typed at most once a day for each account, whatever the app answers: tries in a row are what gets an account locked. */

const NOW = Date.parse('2026-12-27T10:00:00.000Z')
const HOUR_MS = 3_600_000
const isoAt = (ms: number): string => new Date(ms).toISOString()
const hoursAgo = (hours: number): string => isoAt(NOW - hours * HOUR_MS)

const ID = 'acc-1'
const LOGIN_NAME = 'teen.login@example.test'
const TYPED_TODAY = 'The app asks this account to log in again, and SafetyAudit types a password at most once a day.'
const NEEDS_RECONNECTING = 'This account needs reconnecting.'
const REFUSED = 'The app still asks this account to log in after its login name and password were typed.'

let repo: AppRepository
const onNeedsPerson = vi.fn(async (_account: TestAccount, _why: string, _at: string): Promise<void> => undefined)

beforeEach(async () => {
  repo = createMemoryAppRepository()
  await repo.addTestAccount({
    id: ID, projectId: 'p-1', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: LOGIN_NAME, handles: [], passwordCiphertext: 'sealed', untouched: false, createdBy: null,
  })
})

afterEach(() => {
  onNeedsPerson.mockReset()
  vi.restoreAllMocks()
})

const stored = async (): Promise<TestAccount> => (await repo.getTestAccount(ID)) as TestAccount
const gateAt = (now = NOW, over: Partial<AppRepository> = {}): PasswordGate => createPasswordGate({ appRepo: { ...repo, ...over }, onNeedsPerson, now: () => now })

describe('mayTypePassword', () => {
  it.each([
    ['was never typed', 'not_connected', null, null],
    ['was typed 25 hours ago', 'connected', hoursAgo(25), null],
    ['was typed 23 hours ago', 'connected', hoursAgo(23), TYPED_TODAY],
    ['was typed a moment ago', 'not_connected', isoAt(NOW), TYPED_TODAY],
    ['was typed days ago, but the account needs reconnecting', 'needs_reconnect', hoursAgo(72), NEEDS_RECONNECTING],
  ] as const)('answers for a password that %s', (_what, connection, passwordTriedAt, answer) => {
    expect(mayTypePassword({ connection, passwordTriedAt }, NOW)).toBe(answer)
  })
})

describe('createPasswordGate: may the password be typed?', () => {
  it('writes the try down before it says yes', async () => {
    expect(await gateAt().mayType(ID, 'password')).toBeNull()
    expect((await stored()).passwordTriedAt).toBe(isoAt(NOW))
    expect(onNeedsPerson).not.toHaveBeenCalled()
  })

  it('says no 23 hours after the last try: the account needs a person, who is told once', async () => {
    await repo.updateTestAccount(ID, { connection: 'connected', passwordTriedAt: hoursAgo(23) })
    const gate = gateAt()
    expect(await gate.mayType(ID, 'password')).toBe(TYPED_TODAY)
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: TYPED_TODAY, passwordTriedAt: hoursAgo(23) })
    expect(onNeedsPerson).toHaveBeenCalledTimes(1)
    expect(onNeedsPerson).toHaveBeenCalledWith(expect.objectContaining({ id: ID, label: 'Teen 15' }), TYPED_TODAY, isoAt(NOW))
  })

  it('says yes 25 hours after the last try, and starts a new day', async () => {
    await repo.updateTestAccount(ID, { connection: 'connected', passwordTriedAt: hoursAgo(25) })
    expect(await gateAt().mayType(ID, 'password')).toBeNull()
    expect(await stored()).toMatchObject({ connection: 'connected', passwordTriedAt: isoAt(NOW) })
  })

  it('says no for an account that already needs reconnecting, and tells nobody again', async () => {
    await repo.updateTestAccount(ID, { connection: 'needs_reconnect', connectionNote: REFUSED, passwordTriedAt: hoursAgo(72) })
    expect(await gateAt().mayType(ID, 'password')).toBe(NEEDS_RECONNECTING)
    expect(await stored()).toMatchObject({ connectionNote: REFUSED, passwordTriedAt: hoursAgo(72) })
    expect(onNeedsPerson).not.toHaveBeenCalled()
  })

  it('counts the login name and the password of one form as one try', async () => {
    const claim = vi.fn(repo.claimPasswordTry)
    const gate = gateAt(NOW, { claimPasswordTry: claim })
    expect([await gate.mayType(ID, 'password'), await gate.mayType(ID, 'password')]).toEqual([null, null])
    expect(claim).toHaveBeenCalledTimes(1)
  })

  it('lets the password into its field once: a button SafetyAudit does not know may have sent it', async () => {
    const gate = gateAt()
    await gate.mayType(ID, 'login')
    await gate.mayType(ID, 'password')
    gate.passwordTyped(ID)
    expect(await gate.mayType(ID, 'password')).toBe(TYPED_TODAY)
    expect((await stored()).connection).toBe('needs_reconnect')
    expect(onNeedsPerson).toHaveBeenCalledTimes(1)
  })

  it('lets the login name go in after the password, until the form is sent', async () => {
    const gate = gateAt()
    await gate.mayType(ID, 'password')
    gate.passwordTyped(ID)
    expect(await gate.mayType(ID, 'login')).toBeNull()
    gate.sent(ID)
    expect(await gate.mayType(ID, 'login')).toBe(TYPED_TODAY)
  })

  it('gives no right to type by noting a typed password: the try is still written down first', async () => {
    const gate = gateAt()
    gate.passwordTyped(ID)
    expect(await gate.mayType(ID, 'login')).toBeNull()
    expect((await stored()).passwordTriedAt).toBe(isoAt(NOW))
  })

  it('counts what is typed after the form was sent as another try', async () => {
    const gate = gateAt()
    await gate.mayType(ID, 'password')
    gate.sent(ID)
    expect(await gate.mayType(ID, 'password')).toBe(TYPED_TODAY)
    expect((await stored()).connection).toBe('needs_reconnect')
    expect(onNeedsPerson).toHaveBeenCalledTimes(1)
  })

  it('lets only one of two servers type at the same moment, and does not call the other one a failure', async () => {
    const answers = await Promise.all([gateAt().mayType(ID, 'password'), gateAt().mayType(ID, 'password')])
    expect(answers.filter((answer) => answer === null)).toHaveLength(1)
    expect(answers).toContain('Another check is signing this account in right now.')
    expect(await stored()).toMatchObject({ connection: 'not_connected', connectionNote: null })
    expect(onNeedsPerson).not.toHaveBeenCalled()
  })

  it('says no for an account that was removed meanwhile', async () => {
    await repo.deleteTestAccount(ID)
    expect(await gateAt().mayType(ID, 'password')).toBe('This account was removed.')
  })

  it("says no when the try can't be written down, and logs no login name", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const gate = gateAt(NOW, { claimPasswordTry: () => Promise.reject(new Error(`connect ETIMEDOUT for ${LOGIN_NAME}`)) })
    expect(await gate.mayType(ID, 'password')).toBe("The day's try at the password couldn't be written down, so nothing was typed.")
    expect(await stored()).toMatchObject({ connection: 'not_connected', passwordTriedAt: null })
    expect(logged).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logged.mock.calls)).not.toContain(LOGIN_NAME)
  })
})

describe('createPasswordGate: what came of it', () => {
  it('records the account as connected once its sign-in is kept, and still types nothing more that day', async () => {
    const gate = gateAt()
    await gate.mayType(ID, 'password')
    gate.sent(ID)
    await gate.signedIn(ID, true)
    expect(await stored()).toMatchObject({ connection: 'connected', connectionNote: null, connectionCheckedAt: isoAt(NOW) })
    expect(await gateAt(NOW + 3 * HOUR_MS).mayType(ID, 'password')).toBe(TYPED_TODAY)
    expect((await stored()).connection).toBe('needs_reconnect')
    expect(onNeedsPerson).toHaveBeenCalledTimes(1)
  })

  it('does not call an account connected when its sign-in was not kept', async () => {
    const gate = gateAt()
    await gate.mayType(ID, 'password')
    gate.sent(ID)
    await gate.signedIn(ID, false)
    expect(await stored()).toMatchObject({ connection: 'not_connected', connectionCheckedAt: null })
  })

  it('records why the app refused it, and tells one person once, also when it is refused twice', async () => {
    const gate = gateAt()
    await gate.mayType(ID, 'password')
    gate.sent(ID)
    await gate.refused(ID, REFUSED)
    await gate.refused(ID, 'The page asks for a captcha.')
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: REFUSED })
    expect(onNeedsPerson).toHaveBeenCalledTimes(1)
    expect(onNeedsPerson).toHaveBeenCalledWith(expect.objectContaining({ id: ID }), REFUSED, isoAt(NOW))
  })

  it('allows a try again once the account got a new password', async () => {
    const gate = gateAt()
    await gate.mayType(ID, 'password')
    gate.sent(ID)
    await gate.refused(ID, REFUSED)
    await repo.updateTestAccount(ID, { passwordCiphertext: 'sealed again', connection: 'not_connected', connectionNote: null, passwordTriedAt: null })
    expect(await gate.mayType(ID, 'password')).toBeNull()
  })

  it("only logs an outcome that can't be recorded, without a login name", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const gate = gateAt(NOW, { updateTestAccount: () => Promise.reject(new Error(`no connection for ${LOGIN_NAME}`)) })
    await expect(gate.signedIn(ID, true)).resolves.toBeUndefined()
    await expect(gate.refused(ID, REFUSED)).resolves.toBeUndefined()
    expect(logged).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(logged.mock.calls)).not.toContain(LOGIN_NAME)
  })
})
