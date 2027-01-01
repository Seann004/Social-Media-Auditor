import { InfoIcon as Info } from '@phosphor-icons/react'

const WHAT = { app: 'the app', repo: 'the code repository' } as const

/** For the auditor: the head auditor hasn't set this source up yet, so there are no steps to show. */
export default function NotSetUpNote({ source }: { source: keyof typeof WHAT }) {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700 ring-1 ring-slate-200">
      <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-slate-500" />
      <span>The head auditor hasn&apos;t set up {WHAT[source]} yet. Ask them to add it, then come back here.</span>
    </p>
  )
}
