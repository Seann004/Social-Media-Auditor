import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { BellIcon, ClipboardTextIcon, FileMagnifyingGlassIcon, FilePlusIcon, HandPalmIcon, PlugsIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { shownTime } from '../guidelineTracking/format'
import type { Notice, NoticeList } from './types'
import { useNotifications } from './useNotifications'

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
const ICONS = {
  new_version: FilePlusIcon,
  blocked: HandPalmIcon,
  check_failed: WarningCircleIcon,
  possible_version: FileMagnifyingGlassIcon,
  account_reconnect: PlugsIcon,
  audit_finished: ClipboardTextIcon,
} as const
const MOST_SHOWN = 9

/** News for the person signed in: new versions of guidelines, websites to look at by hand, test accounts to reconnect, audits that have finished. */
export default function NotificationBell() {
  const { list, error, refresh, read } = useNotifications()
  const [isOpen, setIsOpen] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const unread = list?.unread ?? 0

  useEffect(() => {
    if (!isOpen) return
    const onPointer = (e: MouseEvent) => {
      if (!area.current?.contains(e.target as Node)) setIsOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [isOpen])

  function toggle() {
    if (!isOpen) void refresh()
    setIsOpen(!isOpen)
  }

  function follow(notice: Notice) {
    setIsOpen(false)
    if (notice.readAt === null) void read([notice.id])
  }

  return (
    <div className="relative shrink-0" ref={area}>
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        title="Notifications"
        className={`relative p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors ${FOCUS}`}
      >
        <BellIcon size={20} weight={unread > 0 ? 'fill' : 'regular'} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[1.125rem] h-[1.125rem] px-1 rounded-full bg-rose-600 text-white text-[0.625rem] font-bold leading-[1.125rem] text-center tabular-nums">
            {unread > MOST_SHOWN ? `${MOST_SHOWN}+` : unread}
          </span>
        )}
      </button>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            role="dialog"
            aria-label="Notifications"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-x-4 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 max-h-[min(32rem,calc(100dvh-6rem))] flex flex-col bg-white border border-slate-200 rounded-xl shadow-lg z-30 overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-100 shrink-0">
              <p className="text-sm font-semibold text-slate-900">Notifications</p>
              {unread > 0 && (
                <button type="button" onClick={() => void read('all')} className={`text-xs font-semibold text-blue-600 hover:text-blue-700 rounded-md ${FOCUS}`}>Mark all as read</button>
              )}
            </div>
            {error && <p role="alert" className="px-4 py-2.5 text-xs text-rose-700 bg-rose-50 border-b border-rose-100 shrink-0">{error}</p>}
            <Notices list={list} hasFailed={error !== null} onFollow={follow} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function Notices({ list, hasFailed, onFollow }: { list: NoticeList | null; hasFailed: boolean; onFollow: (notice: Notice) => void }) {
  if (!list) return hasFailed ? null : <p className="px-4 py-8 text-sm text-slate-500 text-center animate-pulse">Loading…</p>
  if (list.notifications.length === 0) {
    return <p className="px-6 py-8 text-sm text-slate-500 text-center">Nothing yet. News about guidelines, test accounts and audits shows here.</p>
  }
  return (
    <ul className="divide-y divide-slate-100 overflow-y-auto">
      {list.notifications.map((notice) => <Row key={notice.id} notice={notice} onFollow={onFollow} />)}
    </ul>
  )
}

function Row({ notice, onFollow }: { notice: Notice; onFollow: (notice: Notice) => void }) {
  const isUnread = notice.readAt === null
  const Icon = ICONS[notice.kind] ?? BellIcon
  return (
    <li>
      <Link to={notice.link} onClick={() => onFollow(notice)}
        className={`flex items-start gap-3 px-4 py-3 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${isUnread ? 'bg-blue-50/60' : ''}`}>
        <Icon size={18} className={`shrink-0 mt-0.5 ${notice.kind === 'new_version' ? 'text-blue-600' : 'text-amber-600'}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className={`block text-sm text-slate-900 break-words ${isUnread ? 'font-semibold' : 'font-medium'}`}>{notice.title}</span>
          <span className="block text-xs text-slate-600 mt-0.5 whitespace-pre-line break-words">{notice.body}</span>
          <span className="block text-2xs text-slate-500 mt-1 tabular-nums">{shownTime(notice.createdAt)}</span>
        </span>
        {isUnread && <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0 mt-1.5"><span className="sr-only">Unread</span></span>}
      </Link>
    </li>
  )
}
