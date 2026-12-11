/**
 * A report flow on another test account's content: opened by a Report click the safety rules allowed, followed while
 * the page still shows the report and stays on the same address, and never sent (its final button is refused).
 * If the app shows that a report was sent anyway, the run stops and says so.
 */
import { REPORT_OPEN } from './appSafetyWords.js'
import type { AppAction, AppElement, AppView } from './appTypes.js'

export interface ReportFlow {
  targetLabel: string
}

/** Added to the line of every step taken in a report flow. */
export const REPORT_NOTE = '(opened the report options, not sent)'

/** What an app shows once a report has been sent. */
export const REPORT_FILED = /thanks for (?:reporting|letting us know)|report (?:submitted|sent|received)|we received your report/i

export const REPORT_FILED_SUMMARY =
  'The app looked like it sent a report after one click, so SafetyAudit stopped the run; check the test account it was about'

/** Added to the line of the step after which the app showed a sent report. */
export const REPORT_FILED_DETAIL = 'The app showed that a report was sent, so SafetyAudit stopped the run.'

const STILL_REPORTING = /\breport/i

export interface ReportStep {
  /** The flow after this step: null once the page no longer shows the report or the address changed. */
  flow: ReportFlow | null
  /** Whether this step was taken in a report flow (it opened one, or one was open). */
  inFlow: boolean
  /** Whether the page after this step shows that a report was sent. */
  filed: boolean
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return url
  }
}

/** The report flow after a done action, from the flow before it, the control pressed, and the pages before and after. */
export function nextReportFlow(
  flow: ReportFlow | null,
  action: AppAction,
  el: AppElement | null,
  before: AppView | null,
  after: AppView | null,
): ReportStep {
  if (action.type === 'back' || action.type === 'switch_account') return { flow: null, inFlow: false, filed: false }
  const opened = action.type === 'click' && action.target !== undefined && el !== null && REPORT_OPEN.test(el.name) ? { targetLabel: action.target } : null
  const active = flow ?? opened
  if (active === null) return { flow: null, inFlow: false, filed: false }
  const filed = after !== null && REPORT_FILED.test(after.text)
  const samePage = after !== null && before !== null && pathOf(after.url) === pathOf(before.url)
  const stillOpen = !filed && samePage && STILL_REPORTING.test(after?.text ?? '')
  return { flow: stillOpen ? active : null, inFlow: true, filed }
}

/** The step's detail, with the report note, and the stop line when the app sent a report. */
export function reportDetail(detail: string, step: ReportStep): string {
  if (!step.inFlow) return detail
  const noted = `${detail} ${REPORT_NOTE}`.trim()
  return step.filed ? `${noted} ${REPORT_FILED_DETAIL}` : noted
}
