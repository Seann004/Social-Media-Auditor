import { useId } from 'react'
import Button from '../../../components/ui/Button'
import Modal from '../../../components/ui/Modal'
import type { Assignment, ChangeEffects } from '../types'

interface Props {
  effects: ChangeEffects | null
  nameOf: (userId: string) => string
  saving: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Something a person did is set aside or must be done again. */
export const losesWork = ({ stopCounting, reopen, lookAgain }: ChangeEffects): boolean => stopCounting.length + reopen.length + lookAgain.length > 0

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

function perAuditor(list: readonly Assignment[]): [string, number][] {
  return [...new Set(list.map((a) => a.userId))].map((userId) => [userId, list.filter((a) => a.userId === userId).length])
}

function linesOf({ stopCounting, countAgain, reopen, lookAgain, unassigned }: ChangeEffects, nameOf: (userId: string) => string): string[] {
  return [
    ...perAuditor(stopCounting).map(([userId, n]) => `${count(n, 'answer', 'answers')} by ${nameOf(userId)} will stop counting. Nothing is deleted: giving the work back makes ${n === 1 ? 'it' : 'them'} count again.`),
    ...perAuditor(countAgain).map(([userId, n]) => `${count(n, 'earlier answer', 'earlier answers')} by ${nameOf(userId)} will count again.`),
    ...reopen.map((userId) => `${nameOf(userId)}'s submitted part will open again, because an item in it has no answer.`),
    ...(lookAgain.length > 0 ? [`${count(lookAgain.length, 'final answer', 'final answers')} will need another look from you.`] : []),
    ...(unassigned.length > 0 ? [`${count(unassigned.length, 'item has', 'items have')} nobody assigned.`] : []),
  ]
}

export default function SaveChangesDialog({ effects, nameOf, saving, onCancel, onConfirm }: Props) {
  const titleId = useId()
  return (
    <Modal open={effects !== null} onClose={onCancel} labelledBy={titleId} dismissable={!saving}>
      <div className="p-6">
        <h2 id={titleId} className="text-base font-semibold text-slate-800">Save these changes?</h2>
        <ul className="mt-3 space-y-2 list-disc pl-5 text-sm text-slate-600 max-h-[50vh] overflow-y-auto">
          {effects && linesOf(effects, nameOf).map((line) => <li key={line}>{line}</li>)}
        </ul>
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button onClick={onConfirm} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </div>
    </Modal>
  )
}
