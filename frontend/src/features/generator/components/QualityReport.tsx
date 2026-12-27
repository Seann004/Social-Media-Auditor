/** The "Quality checks" panel shown above a Full document result before it is saved: flags, not verdicts. */
import { Check, Warning } from '@phosphor-icons/react'
import type { FailureReason, QualityReport as QualityReportData, RequirementCoverage, ReviewSummary } from '../wholeDocumentApi'
import type { FlagItem } from '../qualityFlags'

/** How many item numbers a row names before it only says there are more. */
const SEVERAL_SHOWN = 6
const REPEATS_SHOWN = 3

type Status = 'ok' | 'look' | 'info'

interface Row {
  label: string
  value: string
  status: Status
  /** Shows the value in amber, for a row that says part of the run did not happen. */
  warn?: boolean
}

function StatusIcon({ status }: { status: Status }) {
  if (status === 'ok') {
    return (
      <span role="img" aria-label="No problems" className="mt-0.5 shrink-0">
        <Check size={12} weight="bold" className="text-emerald-600" aria-hidden="true" />
      </span>
    )
  }
  if (status === 'look') {
    return (
      <span role="img" aria-label="Look at these" className="mt-0.5 shrink-0">
        <Warning size={12} weight="fill" className="text-amber-500" aria-hidden="true" />
      </span>
    )
  }
  return <span className="w-3 shrink-0" aria-hidden="true" />
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** A list of item numbers, with "…" when only the first few are shown. */
function listed(codes: readonly string[], shown: number): string {
  return `${codes.slice(0, shown).join(', ')}${codes.length > shown ? ', …' : ''}`
}

/** Why the review did not run, in the words that follow "Not reviewed: ". */
const NOT_REVIEWED: Record<FailureReason, string> = {
  credit: 'credit used up',
  rate: 'Claude was busy',
  declined: 'Claude declined',
  cut_short: 'the reply was cut short',
  unreadable: 'the reply could not be read',
  failed: 'Claude could not be reached',
}

/** The review's row: what it changed, or why it did not run. */
function reviewRow(review: ReviewSummary): Row {
  if (review.status === 'not_reviewed') {
    return { label: 'Review', value: `Not reviewed: ${NOT_REVIEWED[review.reason]}. The first draft is shown.`, status: 'look', warn: true }
  }
  const parts = [
    review.split > 0 ? `${plural(review.split, 'check', 'checks')} split into ${review.splitInto}` : null,
    review.severitiesChanged > 0 ? `${plural(review.severitiesChanged, 'severity', 'severities')} changed` : null,
    review.ignored > 0 ? `${plural(review.ignored, 'change', 'changes')} not applied` : null,
  ].filter((part): part is string => part !== null)
  return { label: 'Review', value: parts.length === 0 ? 'no changes' : parts.join(' · '), status: 'ok' }
}

/** The requirements row: how many of step one's requirements got a check, naming those that did not. */
function requirementsRow(coverage: RequirementCoverage): Row {
  const { found, withCheck, without } = coverage
  if (without.length === 0) return { label: 'Requirements', value: `${found} found · ${withCheck} with a check`, status: 'ok' }
  return {
    label: 'Requirements',
    value: `${found} found · ${without.length} without a check (${listed(without.map((r) => r.id), SEVERAL_SHOWN)})`,
    status: 'look',
    warn: true,
  }
}

function rows(report: QualityReportData, codeOf: (id: string) => string): Row[] {
  const { quotes, severalThings, repeats, splitLists, categories, severity } = report
  const splitChecks = splitLists.reduce((sum, list) => sum + list.length, 0)
  return [
    { label: 'Quotes found', value: `${quotes.found} of ${quotes.total}`, status: quotes.found === quotes.total ? 'ok' : 'look' },
    {
      label: 'May ask several things',
      value: severalThings.length === 0 ? 'none' : `${severalThings.length} (${listed(severalThings.map(codeOf), SEVERAL_SHOWN)})`,
      status: severalThings.length === 0 ? 'ok' : 'look',
    },
    {
      label: 'Possible repeats',
      value: repeats.length === 0
        ? 'none'
        : `${plural(repeats.length, 'pair', 'pairs')} (${listed(repeats.map(({ first, second }) => `${codeOf(first)}/${codeOf(second)}`), REPEATS_SHOWN)})`,
      status: repeats.length === 0 ? 'ok' : 'look',
    },
    {
      label: 'Lists split into checks',
      value: splitLists.length === 0 ? 'none' : `${plural(splitLists.length, 'list', 'lists')} (${plural(splitChecks, 'check', 'checks')})`,
      status: splitLists.length === 0 ? 'ok' : 'look',
    },
    {
      label: 'One-item categories',
      value: `${categories.oneItem.length} of ${categories.total}`,
      status: categories.oneItem.length === 0 ? 'ok' : 'look',
    },
    { label: 'Severity', value: `critical ${severity.critical} · major ${severity.major} · minor ${severity.minor}`, status: 'info' },
  ]
}

export default function QualityReport({
  report,
  items,
  review,
}: {
  report: QualityReportData
  items: readonly FlagItem[]
  /** Left out for a result from a server without the review pass. */
  review?: ReviewSummary
}) {
  const codes = new Map(items.map((item) => [item.id, item.itemCode]))
  const codeOf = (id: string) => codes.get(id) ?? '?'
  return (
    <section aria-label="Quality checks" className="rounded-xl border border-slate-100 bg-slate-50/50 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h4 className="text-xs font-bold text-slate-700">Quality checks</h4>
        <p className="text-[10px] text-slate-400">Flags to look at before saving, not verdicts.</p>
      </div>
      <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {[
          ...(report.requirements === undefined ? [] : [requirementsRow(report.requirements)]),
          ...(review === undefined ? [] : [reviewRow(review)]),
          ...rows(report, codeOf),
        ].map((row) => (
          <li key={row.label} className="flex items-start gap-1.5 min-w-0">
            <StatusIcon status={row.status} />
            <span className="text-slate-500 shrink-0">{row.label}</span>
            <span className={`ml-auto min-w-0 text-right font-medium break-words ${row.warn ? 'text-amber-700' : 'text-slate-700'}`}>{row.value}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
