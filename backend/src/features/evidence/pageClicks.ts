/**
 * How many clicks each saved screen of an app is from its start page, from what was recorded. Plain counting, no AI.
 * A way counts only when it is known: an unbroken row of clicks, or a screen with a link that leads there. So the number is never
 * too low, but there may be a shorter way that wasn't seen.
 */
import type { AppAction } from './appTypes.js'
import { pageAddressOrNone } from './pageAddress.js'

export interface ClickStep {
  runId: string
  itemId: string | null
  /** Its place among the steps of the run's item. */
  position: number
  pageId: string
  accountId: string | null
  /** The address that was in view after the step. */
  address: string
  /** Whether the step opened the account afresh, on the app's start page. */
  isStart: boolean
  action: AppAction
  /** False for a step that was refused or failed: what was in view after it isn't certain. */
  done: boolean
  /** The controls that were in view after the step, one per line (controlLines). */
  outline: string
}

/** A step with what the counting needs of it. */
interface Screen {
  step: ClickStep
  address: string
  /** The screen that the step pressed a control on. Null when it pressed nothing, or that screen isn't known. */
  pressedOn: string | null
  /** The link that took the step to another page. */
  followed: string | null
  /** Where the links of this screen lead. */
  links: readonly string[]
}

const LEADS_TO = / → (https?:\S+)$/

const linkOf = (line: string | undefined): string | null => LEADS_TO.exec(line ?? '')?.[1] ?? null
const isNext = (step: ClickStep, before: ClickStep): boolean =>
  step.runId === before.runId && step.itemId === before.itemId && step.position === before.position + 1 && step.accountId === before.accountId

function screenOf(step: ClickStep, before: ClickStep | undefined): Screen {
  const { action } = step
  const lines = step.outline.split('\n')
  const address = pageAddressOrNone(step.address)
  const screen: Screen = { step, address, pressedOn: null, followed: null, links: lines.flatMap((line) => linkOf(line) ?? []) }
  const ref = action.type === 'click' || action.type === 'open_link' ? action.ref : undefined
  if (ref === undefined || before === undefined || !isNext(step, before)) return screen
  const pressed = before.outline.split('\n').find((line) => line.startsWith(`${ref} `))
  if (pressed === undefined) return screen
  return { ...screen, pressedOn: before.pageId, followed: address === pageAddressOrNone(before.address) ? null : linkOf(pressed) }
}

/**
 * Whether the step shows a page as a link or an address opens it. A tab or a menu on it takes a click more, and so may a place
 * on the page that the address names after its "#".
 */
const isArrival = ({ step: { action }, followed, address }: Screen): boolean =>
  address !== '' && (followed !== null || (action.type === 'open_link' && action.ref === undefined && action.url?.includes('#') !== true))

/** The clicks to each page, by its id. A page is missing when no way to it is known. */
export function clicksFromStart(recorded: readonly ClickStep[]): Map<string, number> {
  const screens = recorded.map((step, i) => screenOf(step, recorded[i - 1])).filter(({ step }) => step.done)
  // A link may send on to another address. Where it led when it was clicked says so.
  const sentOnTo = new Map(screens.flatMap(({ followed, address }) => (followed === null ? [] : [[followed, address] as const])))
  /** The pages with a link to each address, per account. */
  const linkedFrom = new Map<string, readonly string[]>()
  const keyOf = ({ step }: Screen, address: string): string => `${step.accountId}\n${address}`
  for (const from of screens) {
    // A link to its own address says nothing: in some apps every page has the same one.
    for (const address of new Set(from.links.map((link) => sentOnTo.get(link) ?? link).filter((a) => a !== from.address))) {
      linkedFrom.set(keyOf(from, address), [...(linkedFrom.get(keyOf(from, address)) ?? []), from.step.pageId])
    }
  }

  const clicksTo = new Map<string, number>(screens.filter(({ step }) => step.isStart).map(({ step }) => [step.pageId, 0]))
  const waysTo = screens.map((to) => ({
    pageId: to.step.pageId,
    from: [...(to.pressedOn === null ? [] : [to.pressedOn]), ...(isArrival(to) ? (linkedFrom.get(keyOf(to, to.address)) ?? []) : [])],
  }))
  // A shorter way to one screen may make the way to others shorter, so this goes on until nothing changes.
  for (let isChanged = true; isChanged; ) {
    isChanged = false
    for (const { pageId, from } of waysTo) {
      const clicks = Math.min(...from.map((id) => clicksTo.get(id) ?? Infinity)) + 1
      if (clicks >= (clicksTo.get(pageId) ?? Infinity)) continue
      clicksTo.set(pageId, clicks)
      isChanged = true
    }
  }
  return clicksTo
}

/** The clicks to each address that was in view or that a screen links to, counted on from that screen: for pages that are read without the app. */
export function clicksToLinked(recorded: readonly ClickStep[], clicks: ReadonlyMap<string, number>): Map<string, number> {
  const to = new Map<string, number>()
  const reach = (address: string, count: number): void => {
    if (address !== '') to.set(address, Math.min(count, to.get(address) ?? Infinity))
  }
  for (const step of recorded) {
    const here = clicks.get(step.pageId)
    if (!step.done || here === undefined) continue
    // A page's links to itself, such as a table of contents, take no click to get to the page.
    reach(pageAddressOrNone(step.address), here)
    for (const line of step.outline.split('\n')) reach(pageAddressOrNone(linkOf(line) ?? ''), here + 1)
  }
  return to
}
