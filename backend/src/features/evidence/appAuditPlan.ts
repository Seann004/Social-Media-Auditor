/**
 * What an audit of the whole checklist does next. Only what is stored decides it, so an audit that a restart cut short goes on
 * where it was.
 */
import { z } from 'zod'
import { AUDIT_MAX_CUT_OFF, AUDIT_MAX_NEXT_DAYS, AUDIT_MAX_VISITS, WAIT_FOR_SCREENS_MS } from './config.js'
import type { TestAccount } from './appTypes.js'
import { STOP_REASONS } from './runnerFinish.js'
import type { EvidenceRun } from './types.js'

const setAsideSchema = z.object({
  why: z.string(),
  for: z.enum(['audit', 'day', 'moment']),
  at: z.string(),
  /** When it may be used again; null: not in this audit. */
  until: z.string().nullable(),
})

/** What an audit keeps of its own progress. Its answers are read from what is stored, never counted here. */
const auditStateSchema = z.object({
  /** Items judged from the saved screens and left open: they wait for a visit. */
  waiting: z.array(z.string()).default([]),
  /** Those of them whose first judgement had an answer, only not a proven one. */
  unsure: z.array(z.string()).default([]),
  /** Items this audit couldn't check, for the "audit the rest" that follows. */
  unchecked: z.array(z.string()).default([]),
  /** Visits begun, by item. */
  visits: z.record(z.string(), z.number()).default({}),
  /** The last visits in a row that never came back, because the server stopped during them. */
  cutOff: z.number().default(0),
  /** Accounts the app or a problem has stopped, by account. */
  setAside: z.record(z.string(), setAsideSchema).default({}),
  /** Accounts that were connected at some moment of this audit. */
  connected: z.array(z.string()).default([]),
  /** Items whose answer is proven. */
  proven: z.array(z.string()).default([]),
  /** How often the audit has waited for an account. */
  nextDays: z.number().default(0),
  /** Turns begun. */
  sittings: z.number().default(0),
  /** For the page: items with an answer, and those that an audit from before January 2027 filled in. */
  answered: z.number().default(0),
  filled: z.number().default(0),
  /** Why the audit is ending, from the moment its end is being written. */
  ending: z.enum([...STOP_REASONS, 'done']).nullable().default(null).catch(null),
  /** Why it left items unchecked, as sentences, from that moment too. */
  reasons: z.array(z.string()).default([]),
})

export type AuditState = z.infer<typeof auditStateSchema>
export type SetAsideUntil = AuditState['setAside'][string]

/** What a run has kept of its progress: nothing, when it kept nothing or something else. */
export function auditStateOf(run: Pick<EvidenceRun, 'jobState'>): AuditState {
  const read = auditStateSchema.safeParse(run.jobState ?? {})
  return read.success ? read.data : auditStateSchema.parse({})
}

/** The state without the marks of accounts that a person has signed in again since they were set aside. */
export function withReconnected(state: AuditState, accounts: readonly Pick<TestAccount, 'id' | 'connectionCheckedAt'>[]): AuditState {
  const isBack = ([id, { at }]: [string, SetAsideUntil]): boolean => {
    const seenAt = accounts.find((a) => a.id === id)?.connectionCheckedAt ?? null
    return seenAt !== null && Date.parse(seenAt) > Date.parse(at)
  }
  return { ...state, setAside: Object.fromEntries(Object.entries(state.setAside).filter((entry) => !isBack(entry))) }
}

/** The state without the "not checked" of items that still wait and have no answer: the server stopped before that was stored, so it is done again. */
export function withoutHalfStored(state: AuditState, stored: ReadonlySet<string>): AuditState {
  return { ...state, unchecked: state.unchecked.filter((id) => stored.has(id) || !state.waiting.includes(id)) }
}

export type AuditMove =
  /** Judge the item from the saved screens. */
  | { kind: 'read'; itemId: string }
  /** Look for it in the app. */
  | { kind: 'visit'; itemId: string }
  /** Store what is known of it, with why it isn't looked for (any further). */
  | { kind: 'store'; itemId: string }
  /** Until a person has finished signing an account in, or an account may be used again. */
  | { kind: 'wait'; until: string; for: 'person' | 'account' }
  | { kind: 'end' }

export interface NextMoveInput {
  /** The items to answer, in the order of the checklist; an item answered with another one isn't among them. */
  itemIds: readonly string[]
  /** Those with an answer of this audit, whatever it says. */
  stored: ReadonlySet<string>
  state: AuditState
  /** Items that no visit could show: they need documents, show only in the code, or nowhere. */
  notVisited: ReadonlySet<string>
  /** Connected accounts that nobody is signing in at the moment. */
  accounts: readonly string[]
  /** A person is signing an account of this app in. */
  isSigningIn: boolean
  now: number
}

/** Accounts that may be used now. */
export const usableNow = ({ accounts, state, now }: Pick<NextMoveInput, 'accounts' | 'state' | 'now'>): string[] =>
  accounts.filter((id) => {
    const aside = state.setAside[id]
    return aside === undefined || (aside.until !== null && Date.parse(aside.until) <= now)
  })

/** Whether the server keeps stopping while the app is open, so that the audit opens it no more. */
export const isAppLeft = ({ cutOff }: Pick<AuditState, 'cutOff'>): boolean => cutOff >= AUDIT_MAX_CUT_OFF

/** When the first of the accounts may be used again; null when none may in this audit. */
function nextUse({ accounts, state }: NextMoveInput): string | null {
  const times = accounts.flatMap((id) => state.setAside[id]?.until ?? [])
  return times.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null
}

/**
 * The next thing an audit does: every item is read first. Then those that no visit could show (any more) are stored, so that an
 * audit that ends early keeps them, and the open ones are looked for. What can't be looked for is stored as it is.
 */
export function nextMove(input: NextMoveInput): AuditMove {
  const { itemIds, stored, state, notVisited, now } = input
  const open = itemIds.filter((id) => !stored.has(id) && !state.unchecked.includes(id))
  const [first] = open
  if (first === undefined) return { kind: 'end' }
  const unread = open.find((id) => !state.waiting.includes(id))
  if (unread !== undefined) return { kind: 'read', itemId: unread }

  const isDone = (id: string): boolean => isAppLeft(state) || notVisited.has(id) || (state.visits[id] ?? 0) >= AUDIT_MAX_VISITS
  const finished = open.find(isDone)
  if (finished !== undefined) return { kind: 'store', itemId: finished }
  if (usableNow(input).length > 0) return { kind: 'visit', itemId: first }
  if (input.isSigningIn) return { kind: 'wait', until: new Date(now + WAIT_FOR_SCREENS_MS).toISOString(), for: 'person' }
  const until = state.nextDays < AUDIT_MAX_NEXT_DAYS ? nextUse(input) : null
  return until === null ? { kind: 'store', itemId: first } : { kind: 'wait', until, for: 'account' }
}
