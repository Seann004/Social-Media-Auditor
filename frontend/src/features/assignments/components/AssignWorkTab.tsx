import { useState, type CSSProperties } from 'react'
import { SpinnerIcon as Spinner, UserPlusIcon as UserPlus, WarningCircleIcon as WarningCircle } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { Guideline, User } from '../../../types'
import { holds, type WorkDraft } from '../sectionTicks'
import { isHeadWork, type ChangeEffects, type HeadWork, type WorkItem } from '../types'
import type { Assignments } from '../useAssignments'
import GuidelineBlock from './GuidelineBlock'
import SaveChangesDialog, { losesWork } from './SaveChangesDialog'

interface Props {
  assignments: Assignments
  auditors: readonly User[]
  guidelines: readonly Guideline[]
  onAddAuditor: () => void
  onOpenGuidelines: () => void
  /** After a save: scores and items may have changed. */
  onSaved: () => void
}

const LOCKED_BECAUSE: Partial<Record<HeadWork['submissionStatus'], string>> = {
  pending_review: 'This audit is waiting for your review, so who does what can\'t be changed. Reject it to change the work.',
  approved: 'This audit is approved, so who does what can\'t be changed.',
}

const unassignedIn = (items: readonly WorkItem[], draft: WorkDraft, auditors: readonly User[]): number =>
  items.filter((i) => !auditors.some((a) => holds(draft, i.itemId, a.id))).length

const EMPTY = 'text-center py-10 px-6 bg-white border border-dashed border-slate-200 rounded-xl'

export default function AssignWorkTab({ assignments, auditors, guidelines, onAddAuditor, onOpenGuidelines, onSaved }: Props) {
  const { work, draft, isDirty, isLoading, isSaving, error, saveError, change, preview, save, reload, discard } = assignments
  const [effects, setEffects] = useState<ChangeEffects | null>(null)

  async function store(): Promise<void> {
    const isSaved = await save()
    setEffects(null)
    if (isSaved) onSaved()
  }

  async function handleSave(): Promise<void> {
    const planned = await preview()
    if (planned === null) return
    if (losesWork(planned)) setEffects(planned)
    else await store()
  }

  if (!isHeadWork(work) || !draft) {
    return (
      <div className="px-4 md:px-8 py-8">
        {isLoading && <p className="flex items-center gap-2 text-sm text-slate-500"><Spinner size={16} className="animate-spin" /> Loading the work…</p>}
        {!isLoading && error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-rose-600">
            <WarningCircle size={16} weight="fill" className="shrink-0" /> {error}
            <Button variant="secondary" size="xs" onClick={() => void reload()}>Try again</Button>
          </div>
        )}
      </div>
    )
  }

  const lockedBecause = LOCKED_BECAUSE[work.submissionStatus]
  // What is audited is chosen in the Checklist tab.
  const items = work.items.filter((i) => i.on)
  const nobody = unassignedIn(items, draft, auditors)
  const isFirstSave = !work.divided
  const canSave = isDirty || isFirstSave
  const nameOf = (userId: string): string => auditors.find((a) => a.id === userId)?.name ?? 'Someone who left'
  const blocks = [...new Set(items.map((i) => i.guidelineId))].map((id) => ({ id, name: guidelines.find((g) => g.id === id)?.name ?? 'Guideline', items: items.filter((i) => i.guidelineId === id) }))

  return (
    <div>
      <div className="px-4 md:px-8 py-6 md:py-8 w-full max-w-6xl">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-slate-800 mb-1">Assign work</h2>
            <p className="text-sm text-slate-500">Choose who does each section. Tick two auditors on the same section to have it checked twice. To choose what is audited, use the Checklist tab.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={onOpenGuidelines}>Add or remove guidelines</Button>
        </div>

        {lockedBecause && <p className="mb-4 px-4 py-3 text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg">{lockedBecause}</p>}
        {!lockedBecause && isFirstSave && auditors.length > 0 && (
          <p className="mb-4 px-4 py-3 text-sm text-blue-800 bg-blue-50 border border-blue-200 rounded-lg">
            Right now everyone does everything. Once you save, each auditor sees only their own items and submits their own part.
          </p>
        )}

        {auditors.length === 0 ? (
          <div className={EMPTY}>
            <p className="text-sm font-medium text-slate-700">No auditors on this project yet</p>
            <p className="text-sm text-slate-500 mt-1 mb-4">Add an auditor, then choose what they do.</p>
            <Button size="sm" onClick={onAddAuditor}><UserPlus size={14} /> Add an auditor</Button>
          </div>
        ) : blocks.length === 0 ? (
          <p className={`${EMPTY} text-sm text-slate-500`}>{work.items.length > 0 ? 'Every item is turned off. Turn items on in the Checklist tab.' : 'This project has no checklist yet. Add a guideline first.'}</p>
        ) : (
          <>
            <div className="md:overflow-x-auto">
              {/* Wide enough for a column for each auditor; a phone lists them under each section instead. */}
              <div className="space-y-5 md:min-w-[var(--work-width)]" style={{ '--work-width': `${30 + auditors.length * 6}rem` } as CSSProperties}>
              {blocks.map((b) => <GuidelineBlock key={b.id} name={b.name} items={b.items} auditors={auditors} draft={draft} locked={Boolean(lockedBecause) || isSaving} onChange={change} />)}
              </div>
            </div>
            {!lockedBecause && (canSave || isSaving || saveError) && (
              <div className="sticky bottom-0 z-10 mt-5 -mx-4 md:mx-0 px-4 py-3 flex flex-wrap items-center justify-end gap-3 bg-white border-t md:border border-slate-200 md:rounded-xl">
                {saveError ? (
                  <div role="alert" className="flex flex-wrap items-center gap-2 mr-auto text-sm text-rose-600">
                    <WarningCircle size={15} weight="fill" className="shrink-0" /> {saveError}
                    <Button variant="secondary" size="xs" onClick={() => void reload()}>Reload</Button>
                  </div>
                ) : <p className={`mr-auto text-sm tabular-nums ${nobody > 0 ? 'text-amber-700' : 'text-slate-500'}`}>{nobody > 0 ? `${nobody} ${nobody === 1 ? 'item has' : 'items have'} nobody assigned` : 'Every item has an auditor'}</p>}
                {isDirty && <Button variant="ghost" onClick={discard} disabled={isSaving}>Undo changes</Button>}
                <Button onClick={() => void handleSave()} disabled={isSaving || !canSave}>{isSaving ? 'Saving…' : 'Save'}</Button>
              </div>
            )}
          </>
        )}
      </div>
      <SaveChangesDialog effects={effects} nameOf={nameOf} saving={isSaving} onCancel={() => setEffects(null)} onConfirm={() => void store()} />
    </div>
  )
}
