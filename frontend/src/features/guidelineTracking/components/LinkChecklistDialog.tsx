import { useEffect, useId, useState } from 'react'
import Button from '../../../components/ui/Button'
import { fetchLinkCandidates, linkGuideline } from '../api'
import type { LinkCandidate, LinkCandidates } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import { FIELD, LABEL } from './styles'

interface LinkChecklistDialogProps {
  guidelineId: string
  guidelineName: string
  /** The guideline that now holds everything. */
  onLinked: (guidelineId: string) => void
  onClose: () => void
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : 'Something went wrong. Please try again.')

function optionText({ guidelineName, questionCount, samePdfs }: LinkCandidate): string {
  const questions = `${questionCount} ${questionCount === 1 ? 'question' : 'questions'}`
  const same = samePdfs.length === 0 ? '' : ` · has the same PDF as ${samePdfs.map((n) => `Version ${n}`).join(', ')}`
  return `${guidelineName} · ${questions}${same}`
}

/** An admin moves this guideline's PDFs and website tracking onto a library checklist, so that one guideline holds both. */
export default function LinkChecklistDialog({ guidelineId, guidelineName, onLinked, onClose }: LinkChecklistDialogProps) {
  const selectId = useId()
  const [list, setList] = useState<LinkCandidates | null>(null)
  const [chosen, setChosen] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchLinkCandidates(guidelineId, controller.signal).then(setList, (err: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(err))
    })
    return () => controller.abort()
  }, [guidelineId])

  async function link() {
    setBusy(true)
    setError(null)
    try {
      onLinked((await linkGuideline(guidelineId, chosen)).guidelineId)
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  const canChoose = list !== null && list.blocked === null && list.candidates.length > 0
  return (
    <Dialog title="Link to a library checklist" subtitle={guidelineName} onClose={onClose} busy={busy} footer={
      <>
        <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
        {canChoose && <Button size="sm" onClick={link} disabled={busy || chosen === ''}>{busy ? 'Linking…' : 'Link'}</Button>}
      </>
    }>
      <div className="space-y-4">
        {list === null && !error && <p className="text-sm text-slate-500">Loading the library checklists…</p>}
        {list?.blocked && <ErrorNote>{list.blocked}</ErrorNote>}
        {list && !list.blocked && list.candidates.length === 0 && (
          <p className="text-sm text-slate-600">No library checklist can be linked: every one either has no questions or already tracks a web address.</p>
        )}
        {canChoose && (
          <>
            <p className="text-sm text-slate-600">
              Use a checklist that is already in the library. The PDF versions and website tracking move onto the chosen guideline,
              after its own versions. A PDF it already has is kept once. {guidelineName} is then deleted, and the AI checklist update
              compares new versions with the chosen checklist's questions.
            </p>
            <div>
              <label htmlFor={selectId} className={LABEL}>Library checklist</label>
              <select id={selectId} value={chosen} onChange={(e) => setChosen(e.target.value)} disabled={busy} className={FIELD}>
                <option value="" disabled>Choose a checklist</option>
                {list.candidates.map((c) => <option key={c.guidelineId} value={c.guidelineId}>{optionText(c)}</option>)}
              </select>
            </div>
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Dialog>
  )
}
