// What the website says about an audit of the whole checklist. No store access, no mutation.
import type { AuditOffer, RunView, SavedScreens } from './types'

const MINUTE_MS = 60_000
/** An audit that waits for the screens looks again after a minute: such a wait isn't worth a time. */
const SHORT_WAIT_MS = 2 * MINUTE_MS

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
const day = (date: Date): string => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const usd = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2))

export const isAudit = (run: RunView | null): boolean => run?.kind === 'audit'

/** When a waiting audit goes on, if that isn't in a moment. */
function goesOnAt(run: RunView, now: Date): Date | null {
  const at = run.status === 'queued' && run.audit?.continuesAt ? new Date(run.audit.continuesAt) : null
  return at !== null && at.getTime() - now.getTime() > SHORT_WAIT_MS ? at : null
}

export const isWaitingLong = (run: RunView | null, now: Date = new Date()): boolean => run !== null && goesOnAt(run, now) !== null

/** "Goes on at 23:05", "Goes on tomorrow at 09:10" or "Goes on 30 Dec at 09:10". */
function goesOnText(at: Date, now: Date): string {
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (at.toDateString() === now.toDateString()) return `Goes on at ${time}`
  return `Goes on ${at.toDateString() === tomorrow.toDateString() ? 'tomorrow' : day(at)} at ${time}`
}

/** What an audit that hasn't ended is doing. */
export function auditStateText(run: RunView, now: Date = new Date()): string {
  if (run.audit?.stopping) return 'Stopping…'
  const at = goesOnAt(run, now)
  if (at !== null) return goesOnText(at, now)
  return run.startedAt === null ? 'Waiting to start' : 'Auditing the checklist'
}

export const doneText = (run: RunView): string => `${run.categoriesDone} of ${run.categoriesTotal} done`

/** "48 of 122 done · 31 answered · 17 need a closer look": the last are the items the saved screens left open. */
export function auditCounts(run: RunView): string {
  const { answered, waiting } = run.audit ?? { answered: 0, waiting: 0 }
  const open = waiting === 0 ? [] : [`${waiting} ${waiting === 1 ? 'needs' : 'need'} a closer look`]
  return [doneText(run), `${answered} answered`, ...open].join(' · ')
}

/** "about $5–13", or "up to $1" when it may cost next to nothing. Null when there is no price. */
export function priceText({ estimate }: Pick<AuditOffer, 'estimate'>): string | null {
  if (estimate === null || estimate.high === 0) return null
  if (estimate.low === 0) return `up to $${usd(estimate.high)}`
  return estimate.low === estimate.high ? `about $${usd(estimate.high)}` : `about $${usd(estimate.low)}–${usd(estimate.high)}`
}

export const limitText = ({ limitUsd }: Pick<AuditOffer, 'limitUsd'>): string | null => (limitUsd === null ? null : `stops at $${usd(limitUsd)}`)

/** "122 items · about $5–13 · stops at $15". */
export function itemsAndPrice(offer: AuditOffer): string {
  const price = priceText(offer)
  return [plural(offer.items, 'item'), price, price === null ? null : limitText(offer)].filter((part) => part !== null).join(' · ')
}

export const screensText = ({ count, savedAt }: SavedScreens): string => `${plural(count, 'screen')} saved ${day(new Date(savedAt))}`
