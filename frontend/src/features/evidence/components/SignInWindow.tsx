import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { UseSignInWindowResult } from '../useSignInWindow'
import LivePictureView from './LivePicture'

const NEVER_TYPES = 'Click and type in the picture. SafetyAudit never types or solves anything here.'
const BUTTON = 'rounded-lg px-3 py-1.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50'
const PLAIN = `${BUTTON} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`
const PRIMARY = `${BUTTON} bg-blue-600 text-white hover:bg-blue-700`

interface Props {
  label: string
  signIn: UseSignInWindowResult
  /** Called once the sign-in was saved, to reload the accounts. */
  onSaved(): void | Promise<void>
}

/**
 * The sign-in window, shown under its account: a live picture of SafetyAudit's own browser on the app's sign-in page.
 * The auditor signs in there (and answers any code or puzzle). Done keeps the sign-in once the account is seen signed in, so
 * that later runs start signed in. When SafetyAudit can't tell, the auditor may say so instead.
 */
export default function SignInWindow({ label, signIn: win, onSaved }: Props) {
  /** The question before a sign-in is kept that SafetyAudit can't tell about. */
  const [question, setQuestion] = useState<'none' | 'shown' | 'declined'>('none')
  const questionId = useId()
  const box = useRef<HTMLElement>(null)
  const hasPicture = win.picture !== null
  const refused = win.windowId === null && win.error !== null
  const asksToKeep = win.canKeep && question === 'shown'

  // The picture makes the window much taller, so its buttons would open below the edge of the screen.
  useEffect(() => {
    if (hasPicture) box.current?.scrollIntoView({ block: 'nearest' })
  }, [hasPicture])

  async function finish(keep = false): Promise<void> {
    setQuestion('none')
    if (await win.done(keep)) await onSaved()
  }

  return (
    <li>
      <section ref={box} aria-label={`Sign in to the app as ${label}`} className="border-t border-slate-100 bg-slate-50/60 px-3 py-3">
        <p className="text-sm font-semibold text-slate-900">Sign in to the app as {label}</p>
        <p className="mt-0.5 text-xs text-slate-600">{NEVER_TYPES}</p>
        <div className="mt-2">
          {win.picture ? (
            <LivePictureView picture={win.picture} interactive={!refused && !win.checking} onClick={win.click} onDrag={win.drag} onKeys={win.keys} />
          ) : refused ? null : (
            <p className="text-xs text-slate-500">Opening the app…</p>
          )}
        </div>
        {win.busy && (
          <p aria-live="polite" className="mt-1 text-xs text-slate-500">
            {win.checking ? 'Checking the sign-in…' : 'Sending…'}
          </p>
        )}
        {win.error && (
          <p role="alert" className="mt-1 text-xs text-rose-600">
            {win.error}
          </p>
        )}
        {asksToKeep ? (
          <p id={questionId} className="mt-2 text-xs font-medium text-slate-700">
            {`Is ${label} signed in on the picture? Checks will start with this sign-in.`}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {refused ? (
            <button type="button" onClick={win.close} className={PLAIN}>
              Close
            </button>
          ) : asksToKeep ? (
            // The keys keep the browser from turning the pressed button, with the focus still on it, into "Yes, keep it".
            <Fragment key="question">
              <button type="button" autoFocus aria-describedby={questionId} onClick={() => setQuestion('declined')} className={PLAIN}>
                No, go back
              </button>
              <button type="button" aria-describedby={questionId} onClick={() => void finish(true)} className={PRIMARY}>
                Yes, keep it
              </button>
            </Fragment>
          ) : (
            <Fragment key="window">
              <button type="button" onClick={win.close} className={PLAIN}>
                Cancel
              </button>
              {win.canKeep ? (
                <button type="button" autoFocus={question === 'declined'} onClick={() => setQuestion('shown')} className={PLAIN}>
                  Keep it anyway
                </button>
              ) : null}
              <button type="button" disabled={win.windowId === null || win.busy} onClick={() => void finish()} className={PRIMARY}>
                Done
              </button>
            </Fragment>
          )}
        </div>
      </section>
    </li>
  )
}
