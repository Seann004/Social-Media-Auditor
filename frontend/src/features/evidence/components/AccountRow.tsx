import type { TestAccountView } from '../types'
import type { ConnectionAnswer } from '../useConnectionCheck'
import ConnectionChip from './ConnectionChip'

const AGE_LABEL = { under_18: 'Under 18', adult: 'Adult' } as const
/** Under-18 accounts are the ones the checks are about: they get the brand tint, adults stay neutral. */
const TONE = {
  under_18: 'bg-blue-50 text-blue-700 ring-blue-200',
  adult: 'bg-slate-100 text-slate-600 ring-slate-200',
} as const
const LINK_BUTTON = 'rounded text-xs text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50'
/** Connecting is what an account waits for, so it stands out from the links beside it. */
const STEP_BUTTON =
  'rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50'

export interface AccountActions {
  /** The audit is locked, so the account can't be changed. It can still be connected and checked. */
  disabled: boolean
  /** False when the server has no key: the account can be removed, not edited or connected. */
  canEdit: boolean
  connectDisabled: boolean
  /** The element that says why it can't be connected or checked now. */
  connectReasonId?: string
  /** Opens the sign-in window under this row. */
  onConnect(): void
  onCheck(): void
  onEdit(): void
  onRemove(): void
}

interface Props {
  account: TestAccountView
  /** What "Check again" found on this account. */
  answer?: ConnectionAnswer | null
  /** Left out for an account of another project: only that project changes it. */
  actions?: AccountActions
}

function RowButtons({ account, actions }: { account: TestAccountView; actions: AccountActions }) {
  const { label, connection } = account
  const isConnected = connection === 'connected'
  const step = isConnected ? 'Check again' : connection === 'needs_reconnect' ? 'Reconnect' : 'Connect'
  // SafetyAudit couldn't tell whether this one is signed in, so a check can't tell when it no longer is.
  const isConfirmedByHand = isConnected && account.connectionNote !== null
  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 pl-11 sm:w-auto sm:justify-end sm:pl-0">
      {actions.canEdit && isConfirmedByHand ? (
        <button
          type="button"
          disabled={actions.connectDisabled}
          aria-describedby={actions.connectReasonId}
          onClick={actions.onConnect}
          aria-label={`Sign in again ${label}`}
          className={LINK_BUTTON}
        >
          Sign in again
        </button>
      ) : null}
      {actions.canEdit ? (
        <button
          type="button"
          disabled={actions.connectDisabled}
          aria-describedby={actions.connectReasonId}
          onClick={isConnected ? actions.onCheck : actions.onConnect}
          aria-label={`${step} ${label}`}
          className={isConnected ? LINK_BUTTON : STEP_BUTTON}
        >
          {step}
        </button>
      ) : null}
      {actions.canEdit ? (
        <button type="button" disabled={actions.disabled} onClick={actions.onEdit} aria-label={`Edit ${label}`} className={LINK_BUTTON}>
          Edit
        </button>
      ) : null}
      <button
        type="button"
        disabled={actions.disabled}
        onClick={actions.onRemove}
        aria-label={`Remove ${label}`}
        className="rounded text-xs text-rose-600 hover:text-rose-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
      >
        Remove
      </button>
    </div>
  )
}

/** One saved test account: who it is, whether SafetyAudit can use it by itself, and the next step. Its password is never shown. */
export default function AccountRow({ account, answer = null, actions }: Props) {
  const initial = account.label.trim().charAt(0).toUpperCase() || '?'
  const age = `${AGE_LABEL[account.ageGroup]}${account.age !== null ? ` (${account.age})` : ''}`
  const hasFailed = answer?.state === 'failed'
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ring-1 ${TONE[account.ageGroup]}`}>
        {initial}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="min-w-0 truncate text-sm font-medium text-slate-900">{account.label}</span>
          <span className={`shrink-0 rounded-full px-2 py-px text-2xs font-medium tabular-nums ring-1 ${TONE[account.ageGroup]}`}>{age}</span>
          {account.untouched ? (
            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-px text-2xs font-medium text-slate-600 ring-1 ring-slate-200">Untouched</span>
          ) : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {account.loginName ? <span className="min-w-0 truncate text-xs text-slate-500">{account.loginName}</span> : null}
          <ConnectionChip account={account} />
        </div>
        {account.connectionNote ? (
          <p className={`mt-1 text-xs ${account.connection === 'needs_reconnect' ? 'text-amber-700' : 'text-slate-500'}`}>{account.connectionNote}</p>
        ) : null}
        {answer ? (
          <p role={hasFailed ? 'alert' : 'status'} className={`mt-1 text-xs ${hasFailed ? 'text-rose-600' : 'text-slate-600'}`}>
            {answer.text}
          </p>
        ) : null}
      </div>
      {actions ? <RowButtons account={account} actions={actions} /> : null}
    </li>
  )
}
