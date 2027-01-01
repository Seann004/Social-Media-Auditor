const READY = 'Ready. An auditor on this project can run the check.'
const ADD_AUDITOR = 'Add an auditor to this project. Only an auditor can run the check.'

interface Props {
  /** The set-up is complete and a check could start now. */
  ready: boolean
  hasAuditor: boolean
}

/** Tells the head auditor what happens next: they set a check up, and an auditor runs it. */
export default function SetupOnlyNote({ ready, hasAuditor }: Props) {
  if (!ready) return null
  return (
    <p className={`rounded-lg px-3 py-2 text-sm ring-1 ${hasAuditor ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>
      {hasAuditor ? READY : ADD_AUDITOR}
    </p>
  )
}
