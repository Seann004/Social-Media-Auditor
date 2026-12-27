import { useEffect, useState } from 'react'
import { SpinnerIcon as Spinner } from '@phosphor-icons/react'
import { getRunChanges } from '../api'
import { APP_STEPS_PER_CHECK, currentItemLabel } from '../appState'
import type { PickItem } from '../appState'
import { isAudit } from '../auditState'
import { isHttpUrl } from '../safeUrl'
import type { AppChangeView, PageView, RunStatus, RunView } from '../types'
import AppChanges from './AppChanges'

const STATUS_LABEL: Partial<Record<RunStatus, string>> = {
  queued: 'Queued',
  capturing: 'Capturing pages',
  assessing: 'Assessing categories',
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function formatWhen(run: RunView): string | null {
  const date = new Date(run.finishedAt ?? run.startedAt ?? run.createdAt)
  return Number.isNaN(date.getTime()) ? null : dateFormat.format(date)
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

function PageLink({ url }: { url: string }) {
  if (!isHttpUrl(url)) return <span className="break-all text-slate-700">{url}</span>
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="break-all rounded text-blue-600 underline-offset-2 hover:text-blue-700 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500"
    >
      {url}
    </a>
  )
}

function ProblemPages({ pages }: { pages: PageView[] }) {
  const problems = pages.filter((p) => p.accessStatus !== 'ok')
  if (problems.length === 0) return null
  return (
    <div>
      <p className="text-xs font-medium text-slate-700">{plural(problems.length, 'page')} could not be read</p>
      <ul className="mt-1 space-y-1 text-xs">
        {problems.map((p) => (
          <li key={p.id}>
            <PageLink url={p.url} />
            {p.accessDetail ? <span className="block text-slate-500">{p.accessDetail}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Live progress of the latest run while it is queued, capturing or assessing. */
export function RunProgress({ run, pages, items = [] }: { run: RunView; pages: PageView[]; items?: PickItem[] }) {
  if (run.source === 'app') return <AppRunProgress run={run} items={items} />
  if (run.source === 'repo') return <RepoRunProgress run={run} items={items} />
  const failed = pages.filter((p) => p.accessStatus !== 'ok').length
  return (
    <div aria-live="polite" className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
        <Spinner size={14} className="animate-spin text-blue-600" aria-hidden="true" />
        {STATUS_LABEL[run.status] ?? run.status}
      </p>
      <p className="text-xs text-slate-600">
        Pages captured: {run.pagesDone} of {run.pagesTotal}
        {failed > 0 ? `, ${failed} failed` : ''}
      </p>
      <p className="text-xs text-slate-600">Categories assessed: {run.categoriesDone} of {run.categoriesTotal}</p>
      <ProblemPages pages={pages} />
    </div>
  )
}

function AppRunProgress({ run, items }: { run: RunView; items: PickItem[] }) {
  const label = currentItemLabel(run, items)
  return (
    <div aria-live="polite" className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
        <Spinner size={14} className="animate-spin text-blue-600" aria-hidden="true" />
        {run.status === 'queued'
          ? STATUS_LABEL.queued
          : `Checking in the app${label ? `: ${label}` : ''} · ${
              run.currentStep > 0 ? `step ${run.currentStep} of ${APP_STEPS_PER_CHECK}` : 'starting'
            }`}
      </p>
      <p className="text-xs text-slate-600">Items checked: {run.categoriesDone} of {run.categoriesTotal}</p>
    </div>
  )
}

function RepoRunProgress({ run, items }: { run: RunView; items: PickItem[] }) {
  const label = currentItemLabel(run, items)
  const text =
    run.status === 'queued'
      ? STATUS_LABEL.queued
      : run.status === 'capturing'
        ? 'Reading the code'
        : `Checking the code${label ? `: ${label}` : ''}`
  return (
    <div aria-live="polite" className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
        <Spinner size={14} className="animate-spin text-blue-600" aria-hidden="true" />
        {text}
      </p>
      <p className="text-xs text-slate-600">Items checked: {run.categoriesDone} of {run.categoriesTotal}</p>
    </div>
  )
}

/** The settings an app run changed, loaded for the run being summarised. */
function useRunChanges(run: RunView): { changes: AppChangeView[]; failed: boolean; retry(): void } {
  const [loaded, setLoaded] = useState<{ runId: string; changes: AppChangeView[] | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const isApp = run.source === 'app'
  useEffect(() => {
    if (!isApp) return
    let alive = true
    getRunChanges(run.projectId, run.id)
      .then((res) => {
        if (alive) setLoaded({ runId: run.id, changes: res.changes })
      })
      .catch(() => {
        if (alive) setLoaded({ runId: run.id, changes: null })
      })
    return () => {
      alive = false
    }
  }, [isApp, run.projectId, run.id, attempt])
  const current = loaded?.runId === run.id ? loaded : null
  return {
    changes: current?.changes ?? [],
    failed: current !== null && current.changes === null,
    retry: () => setAttempt((n) => n + 1),
  }
}

interface SummaryProps {
  resultRun: RunView
  suggestionCount: number
  flaggedCount: number
  /** Pages of the latest run; listed only when the latest run is the result run. */
  pages: PageView[]
  pagesBelongToResult: boolean
  /** Labels for the items an app run did not check. */
  items?: PickItem[]
}

/** The items a run didn't check. An audit can leave a hundred, so there they are folded away. */
function NotChecked({ labels, count, folded }: { labels: string[]; count: number; folded: boolean }) {
  if (!folded) return <p className="text-xs text-slate-600">Not checked: {labels.join(', ')}</p>
  return (
    <details className="text-xs text-slate-600">
      <summary className="cursor-pointer rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">{plural(count, 'item')} not checked</summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {labels.map((label, i) => (
          <li key={i}>{label}</li>
        ))}
      </ul>
    </details>
  )
}

/** What the last finished run produced. Always about the result run, never the latest. */
export function RunSummary({ resultRun, suggestionCount, flaggedCount, pages, pagesBelongToResult, items = [] }: SummaryProps) {
  const when = formatWhen(resultRun)
  const { changes, failed: changesFailed, retry } = useRunChanges(resultRun)
  if (resultRun.source === 'app' || resultRun.source === 'repo') {
    const known = resultRun.uncheckedItemIds
      .map((id) => items.find((item) => item.id === id)?.label)
      .filter((label): label is string => label !== undefined)
    const gone = resultRun.uncheckedItemIds.length - known.length
    const notChecked = gone > 0 ? [...known, `${gone} item${gone === 1 ? '' : 's'} no longer on the checklist`] : known
    return (
      <section aria-label="Last run" className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900">Last run</h3>
        <p className="text-xs text-slate-600">
          {when ? <time dateTime={resultRun.finishedAt ?? resultRun.createdAt}>{when}</time> : null}
          {when ? ' · ' : ''}
          {plural(suggestionCount, 'suggestion')} · {flaggedCount} flagged
        </p>
        {resultRun.error ? <p className="text-xs text-amber-700">{resultRun.error}</p> : null}
        {notChecked.length > 0 ? <NotChecked labels={notChecked} count={resultRun.uncheckedItemIds.length} folded={isAudit(resultRun)} /> : null}
        {resultRun.source !== 'app' ? null : changesFailed ? (
          <p className="flex flex-wrap items-center gap-2 text-xs text-amber-700">
            The changed settings of this run could not be loaded.
            <button type="button" onClick={retry} className="rounded text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500">
              Retry
            </button>
          </p>
        ) : (
          <AppChanges changes={changes} />
        )}
      </section>
    )
  }
  return (
    <section aria-label="Last run" className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-900">Last run</h3>
      <p className="text-xs text-slate-600">
        {when ? <time dateTime={resultRun.finishedAt ?? resultRun.createdAt}>{when}</time> : null}
        {when ? ' · ' : ''}
        {plural(resultRun.pagesTotal, 'page')} · {plural(suggestionCount, 'suggestion')} · {flaggedCount} flagged
      </p>
      {resultRun.error ? <p className="text-xs text-amber-700">{resultRun.error}</p> : null}
      {resultRun.unassessedCategories.length > 0 ? (
        <p className="text-xs text-slate-600">Not assessed: {resultRun.unassessedCategories.join(', ')}</p>
      ) : null}
      {pagesBelongToResult ? <ProblemPages pages={pages} /> : null}
    </section>
  )
}
