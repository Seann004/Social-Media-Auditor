/**
 * How many clicks each saved screen of an app is from its start page, from what was recorded. Plain counting, no AI.
 * A way counts only when it is known: an unbroken row of clicks, or a screen with a link that leads there. So the number is never
 * too low, but there may be a shorter way that wasn't seen.
 */
import type { AppAction } from './appTypes.js'

export interface ClickStep {
  runId: string
  /** Its place among the run's steps. */
  position: number
  pageId: string
  accountId: string | null
  /** The address that was in view after the step. */
  address: string
  /** Whether the step opened the account on the app's start page. */
  isStart: boolean
  action: AppAction
  /** False for a step that was refused or failed: what was in view after it isn't certain. */
  done: boolean
  /** The controls that were in view after the step, one per line (controlLines). */
  outline: string
}

/** An address without its query: that holds trackers and the like. */
export const plainAddress = (address: string): string => address.split(/[?#]/)[0] ?? ''

const LEADS_TO = / → (https?:\S+)$/

const lineOf = ({ outline }: ClickStep, ref: string): string | undefined => outline.split('\n').find((line) => line.startsWith(`${ref} `))
const linksOf = ({ outline }: ClickStep): string[] => outline.split('\n').flatMap((line) => LEADS_TO.exec(line)?.[1] ?? [])
const isNext = (step: ClickStep, before: ClickStep): boolean => step.runId === before.runId && step.position === before.position + 1 && step.accountId === before.accountId

/** What a step pressed on the screen before it, and the link that took it to another page. Null when it pressed nothing, or that screen isn't known. */
function pressedBy(step: ClickStep, before: ClickStep | undefined): { on: ClickStep; link: string | null } | null {
  const { action } = step
  const ref = action.type === 'click' || action.type === 'open_link' ? action.ref : undefined
  if (ref === undefined || before === undefined || !isNext(step, before)) return null
  const line = lineOf(before, ref)
  if (line === undefined) return null
  const hasLeft = plainAddress(step.address) !== plainAddress(before.address)
  return { on: before, link: hasLeft ? (LEADS_TO.exec(line)?.[1] ?? null) : null }
}

/** The clicks to each page, by its id. A page is missing when no way to it is known. */
export function clicksFromStart(recorded: readonly ClickStep[]): Map<string, number> {
  const steps = recorded.map((step, i) => ({ step, pressed: pressedBy(step, recorded[i - 1]) })).filter(({ step }) => step.done)
  // A link may send on to another address. Where it led when it was clicked says so.
  const sentOnTo = new Map(steps.flatMap(({ step, pressed }) => (typeof pressed?.link === 'string' ? [[pressed.link, plainAddress(step.address)] as const] : [])))
  // Only the page as a link or an address opens it: a tab or a menu on it takes a click more.
  const isArrival = ({ step, pressed }: (typeof steps)[number]): boolean => typeof pressed?.link === 'string' || (step.action.type === 'open_link' && step.action.ref === undefined)

  const clicksTo = new Map<string, number>(steps.filter(({ step }) => step.isStart).map(({ step }) => [step.pageId, 0]))
  const shorten = (pageId: string, clicks: number): boolean => {
    if ((clicksTo.get(pageId) ?? Infinity) <= clicks) return false
    clicksTo.set(pageId, clicks)
    return true
  }
  // A shorter way to one screen may make the way to others shorter, so this goes on until nothing changes.
  for (let isChanged = true; isChanged; ) {
    const changes = steps.map((to) => {
      const byPress = to.pressed === null ? undefined : clicksTo.get(to.pressed.on.pageId)
      const byLink = !isArrival(to)
        ? []
        : steps.flatMap(({ step: from }) => {
            const clicks = clicksTo.get(from.pageId)
            const leadsThere = (link: string): boolean => (sentOnTo.get(link) ?? link) === plainAddress(to.step.address)
            return clicks !== undefined && from.accountId === to.step.accountId && linksOf(from).some(leadsThere) ? [clicks] : []
          })
      const ways = [...(byPress === undefined ? [] : [byPress]), ...byLink]
      return ways.length > 0 && shorten(to.step.pageId, Math.min(...ways) + 1)
    })
    isChanged = changes.includes(true)
  }
  return clicksTo
}
