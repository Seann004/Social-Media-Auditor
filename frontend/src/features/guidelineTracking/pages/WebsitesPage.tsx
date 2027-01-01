import { useMemo, useState, type ReactNode } from 'react'
import { ArrowsClockwiseIcon, PlusIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { useIsOpen } from '../../../hooks/useIsOpen'
import { useStore } from '../../../store/useStore'
import { checkNow, messageOf, setFrequency } from '../api'
import AddWebsiteDialog from '../components/AddWebsiteDialog'
import { ErrorNote } from '../components/Dialog'
import { BackLink } from '../components/PageHeader'
import { CARD, FOCUS } from '../components/styles'
import WebsiteRow from '../components/WebsiteRow'
import type { CheckStatus, GuidelineOverview } from '../types'
import { useKnownSources } from '../useKnownSources'
import { useWebsites } from '../useWebsites'

type Show = 'all' | 'look' | 'none'
type Named = { id: string; name: string }

const needsLook = (o: GuidelineOverview | undefined): boolean => o !== undefined && (o.unreviewed || o.lastStatus === 'failed' || o.waitingPdfs > 0)
const isTracked = (o: GuidelineOverview | undefined): boolean => o?.tracked === true
const PASSES: Readonly<Record<Show, (o: GuidelineOverview | undefined) => boolean>> = {
  all: isTracked, look: (o) => isTracked(o) && needsLook(o), none: (o) => !isTracked(o) && (o?.versionCount ?? 0) > 0,
}
const SHOW_LABEL: readonly [Show, string][] = [['all', 'All'], ['look', 'Needs a look'], ['none', 'No website']]

type Checked = { id: string; status: CheckStatus | null }

function summaryOf(checked: readonly Checked[], overview: ReadonlyMap<string, GuidelineOverview> | null): string {
  const found = checked.map((c) => c.status)
  const waiting = checked.filter(({ id }) => (overview?.get(id)?.waitingPdfs ?? 0) > 0).length
  const [fresh, failed] = [found.filter((s) => s === 'new_version').length, found.filter((s) => s === 'failed' || s === null).length]
  const facts = [
    ...(fresh > 0 ? [`${fresh} new ${fresh === 1 ? 'version' : 'versions'}`] : []),
    ...(waiting > 0 ? [`${waiting} ${waiting === 1 ? 'has' : 'have'} PDFs to look at`] : []),
    ...(fresh + waiting === 0 ? ['nothing new'] : []),
    ...(failed > 0 ? [`${failed} could not be checked`] : []),
  ]
  return `${found.length} ${found.length === 1 ? 'website' : 'websites'} checked: ${facts.join(', ')}.`
}

/** The websites an admin added, each with the guideline it is for, and the guidelines that have versions but no website. */
export default function WebsitesPage() {
  const all = useStore((s) => s.guidelines)
  const isLoadingLibrary = useStore((s) => s.loading)
  const libraryError = useStore((s) => s.dbError)
  const loadLibrary = useStore((s) => s.initFromDb)
  const isAdmin = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'admin')
  const guidelines = useMemo(() => all.filter((g) => !g.isDeleted && !g.projectId), [all])
  const { overview, error, reload } = useWebsites()
  const known = useKnownSources(isAdmin)
  const [show, setShow] = useState<Show>('all')
  const [dialog, setDialog] = useState<'add' | null>(null)
  const [checking, setChecking] = useState<{ id: string; at: number; of: number } | null>(null)
  /** A text, or the websites of a check of all: what waits there is known once the list is loaded again. */
  const [said, setSaid] = useState<string | readonly Checked[] | null>(null)
  const isOpen = useIsOpen()

  const hasNoLibrary = guidelines.length === 0 && !isLoadingLibrary && libraryError !== null
  const problem = error ?? (hasNoLibrary ? `The guidelines could not be loaded: ${libraryError}` : null)
  const tracked = guidelines.filter((g) => isTracked(overview?.get(g.id)))
  const untracked = guidelines.filter((g) => !isTracked(overview?.get(g.id)))
  const passing = (which: Show) => guidelines.filter((g) => PASSES[which](overview?.get(g.id)))

  /** One after another, to go easy on the websites. Stops when the page is left. */
  async function check(list: readonly Named[]) {
    setSaid(null)
    let found: readonly (Checked & { text: string })[] = []
    for (const [i, { id, name }] of list.entries()) {
      if (!isOpen()) return
      setChecking({ id, at: i + 1, of: list.length })
      const one = await checkNow(id).then(
        ({ check: { status, detail } }) => ({ id, status, text: `${name}: ${detail ?? 'The check is finished.'}` }),
        (err: unknown) => ({ id, status: null, text: `${name}: ${messageOf(err)}` }),
      )
      found = [...found, one]
    }
    if (!isOpen()) return
    setChecking(null)
    setSaid(list.length === 1 ? found[0].text : found)
    reload()
  }

  function tryAgain() {
    if (error) reload()
    if (hasNoLibrary) void loadLibrary()
  }

  const close = () => setDialog(null)

  return (
    <div className="max-w-[1400px] mx-auto px-4 md:px-8 py-6 md:py-8">
      <BackLink to="/guidelines">Guidelines</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-4 mt-2 mb-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Websites</h1>
          <p className="text-slate-500 text-sm mt-1 max-w-2xl">The websites that are tracked, the guideline each is for, and how the last check went. Any website can be added: a page, or a PDF. A guideline without a website keeps its versions by upload.</p>
        </div>
        {isAdmin && overview && (
          <div className="flex flex-wrap gap-2">
            {tracked.length > 0 && <Button variant="secondary" onClick={() => setDialog('add')} disabled={checking !== null}><PlusIcon size={16} aria-hidden />Add website</Button>}
            {tracked.length > 0 && (
              <Button onClick={() => void check(tracked)} disabled={checking !== null}>
                <ArrowsClockwiseIcon size={16} className={checking ? 'animate-spin' : ''} aria-hidden />
                {checking && checking.of > 1 ? `Checking ${checking.at} of ${checking.of}…` : 'Check all websites'}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="space-y-5">
        {problem && <div className="space-y-3"><ErrorNote>{problem}</ErrorNote><Button variant="secondary" size="sm" onClick={tryAgain}>Try again</Button></div>}
        {said && <p role="status" className="text-sm text-slate-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2.5 break-words">{typeof said === 'string' ? said : summaryOf(said, overview)}</p>}
        {!overview && !error && <div className={`${CARD} h-64 animate-pulse`} aria-label="Loading" />}
        {overview && !hasNoLibrary && (
          <section aria-label={show === 'none' ? 'Guidelines without a website' : 'Tracked websites'} className={CARD}>
            <div role="group" aria-label="Which websites" className="flex flex-wrap gap-1.5 px-5 md:px-6 py-3.5 border-b border-slate-100">
              {SHOW_LABEL.map(([key, label]) => (
                <button key={key} type="button" aria-pressed={show === key} onClick={() => setShow(key)}
                  className={`px-3 py-1 text-xs font-semibold rounded-full border transition-colors ${FOCUS} ${show === key ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  {label} <span className="tabular-nums">{passing(key).length}</span>
                </button>
              ))}
            </div>
            <List guidelines={passing(show)} isLoading={isLoadingLibrary && guidelines.length === 0}
              empty={show === 'none' ? 'Every guideline with a saved version has a website.' : tracked.length > 0 ? 'No website here.' : <Empty onAdd={isAdmin ? () => setDialog('add') : null} />}>
              {(g) => (
                <WebsiteRow key={g.id} guideline={g} overview={overview.get(g.id)}
                  actions={isAdmin ? {
                    onCheck: () => void check([g]), onFrequency: async (frequency) => { await setFrequency(g.id, frequency); reload() }, isChecking: checking?.id === g.id, disabled: checking !== null,
                  } : null} />
              )}
            </List>
          </section>
        )}
      </div>

      {dialog === 'add' && (
        <AddWebsiteDialog library={guidelines} untracked={untracked} known={known} onClose={close} onAdded={(text, created) => {
          setSaid(text)
          if (created) void loadLibrary()
          reload()
        }} />
      )}
    </div>
  )
}

function List({ guidelines, isLoading, empty, children }: { guidelines: readonly Named[]; isLoading: boolean; empty: ReactNode; children: (guideline: Named) => ReactNode }) {
  if (guidelines.length === 0) return <div className="text-sm text-slate-500 px-6 py-10 text-center">{isLoading ? 'Loading the guidelines…' : empty}</div>
  return <ul className="divide-y divide-slate-100">{guidelines.map(children)}</ul>
}

function Empty({ onAdd }: { onAdd: (() => void) | null }) {
  return (
    <div className="space-y-3">
      <p>No website is tracked yet.{onAdd ? ' Add one, and the app checks it for new versions.' : ' An admin can add one.'}</p>
      {onAdd && <Button onClick={onAdd}><PlusIcon size={16} aria-hidden />Add website</Button>}
    </div>
  )
}
