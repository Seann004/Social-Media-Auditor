import { useState, useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ArrowRightIcon as ArrowRight,
  PlusIcon as Plus,
  FolderOpenIcon as FolderOpen,
  LockIcon as Lock,
} from '@phosphor-icons/react'
import { useStore } from '../../../store/useStore'
import type { AuditStatus } from '../../../types'
import StatusBadge from '../../audits/components/StatusBadge'
import AuditorAvatar from '../../../components/ui/AuditorAvatar'
import { buttonClasses } from '../../../components/ui/Button'
import { platformColor } from '../../../lib/platformColors'
import { scoreColor, formatPercent } from '../../../lib/scoreColor'

type Filter = 'all' | AuditStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'under_review', label: 'Under Review' },
  { value: 'draft', label: 'Draft' },
]

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.06, delayChildren: 0.05 } },
}
const rowVar = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 100, damping: 22 } },
}

function ScoreBar({ pct }: { pct: number }) {
  const color = scoreColor(pct).bar
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-1.5 flex-1 min-w-0 bg-slate-100 rounded-full overflow-hidden">
        <div
          className={`absolute inset-y-0 left-0 w-full rounded-full origin-left ${color}`}
          style={{
            transform: `scaleX(${Math.min(pct, 100) / 100})`,
            transition: 'transform 0.9s cubic-bezier(0.16,1,0.3,1)',
          }}
        />
      </div>
      <span className="font-mono text-xs text-slate-500 tabular-nums w-12 text-right shrink-0">
        {pct > 0 ? `${formatPercent(pct)}%` : 'n/a'}
      </span>
    </div>
  )
}

function SkeletonRows() {
  return (
    <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="flex items-center gap-5 px-6 py-5 animate-pulse">
          <div className="w-9 h-9 rounded-lg bg-slate-200 shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="h-3.5 w-2/5 rounded bg-slate-200" />
            <div className="h-2.5 w-1/4 rounded bg-slate-100" />
          </div>
          <div className="hidden sm:block w-40 shrink-0 h-2 rounded-full bg-slate-100" />
          <div className="hidden sm:block w-24 shrink-0 h-2 rounded-full bg-slate-100" />
          <div className="h-5 w-20 rounded-md bg-slate-100 shrink-0" />
        </div>
      ))}
    </div>
  )
}

export default function ProjectsPage() {
  const { projects, users, guidelines, complianceMap, ownPartScores, projectItemCounts, currentUserId, initFromDb, loading, dbError } = useStore()
  const [filter, setFilter] = useState<Filter>('all')
  const currentUser = users.find((u) => u.id === currentUserId)
  const isHeadAuditor = currentUser?.role === 'head_auditor'
  const location = useLocation()

  useEffect(() => { initFromDb() }, [location.key])

  if (currentUser?.role === 'admin') {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-6">
        <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mb-4">
          <Lock size={20} className="text-slate-400" />
        </div>
        <h2 className="text-lg font-semibold text-slate-800 mb-1">Access Restricted</h2>
        <p className="text-slate-500 text-sm max-w-xs">Admins manage guidelines only and do not have access to audit projects.</p>
      </div>
    )
  }

  const isAuditor = currentUser?.role === 'auditor'

  const visibleProjects = isAuditor
    ? projects.filter((p) => p.status !== 'draft')
    : projects

  const filtered = visibleProjects.filter((p) => filter === 'all' || p.status === filter)
  const sorted = [...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const visibleFilters = isAuditor
    ? FILTERS.filter((f) => f.value !== 'draft')
    : FILTERS

  return (
    <div className="max-w-[1400px] mx-auto px-4 md:px-8 py-6 md:py-8">
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 100, damping: 20 }}
        className="flex items-center justify-between mb-7"
      >
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Audit Projects</h1>
          <p className="text-slate-500 text-base mt-1">
            {visibleProjects.length} total · {visibleProjects.filter((p) => p.status === 'in_progress').length}{' '}
            active
          </p>
        </div>
        {isHeadAuditor && (
          <Link to="/projects/new" className={buttonClasses('primary', 'md')}>
            <Plus size={14} weight="bold" />
            New Audit
          </Link>
        )}
      </motion.div>

      {dbError && (
        <div role="alert" className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>Couldn't load audits: {dbError}</span>
          <button
            type="button"
            onClick={() => initFromDb()}
            className="shrink-0 text-xs font-semibold text-rose-700 hover:text-rose-800 underline rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
          >
            Retry
          </button>
        </div>
      )}

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.1 }}
        className="flex items-center gap-1 mb-5 border-b border-slate-200 pb-0"
      >
        {visibleFilters.map(({ value, label }) => {
          const count = value === 'all' ? visibleProjects.length : visibleProjects.filter((p) => p.status === value).length
          const active = filter === value
          return (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={[
                'px-3 py-2 text-sm font-medium rounded-t-lg border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
                active
                  ? 'text-blue-700 border-blue-600 bg-blue-50/50'
                  : 'text-slate-500 border-transparent hover:text-slate-700 hover:bg-slate-50',
              ].join(' ')}
            >
              {label}
              <span
                className={`ml-1.5 text-2xs px-1 py-0.5 rounded-md font-mono ${
                  active ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-400'
                }`}
              >
                {count}
              </span>
            </button>
          )
        })}
      </motion.div>

      <AnimatePresence mode="wait">
        {loading && sorted.length === 0 ? (
          <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <SkeletonRows />
          </motion.div>
        ) : sorted.length === 0 ? (
          <motion.div
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex flex-col items-center justify-center py-20 text-center"
          >
            <FolderOpen size={36} className="text-slate-300 mb-3" />
            {visibleProjects.length === 0 ? (
              <>
                <p className="text-slate-500 text-sm font-medium">No audits yet.</p>
                {isHeadAuditor ? (
                  <Link
                    to="/projects/new"
                    className="text-blue-600 text-sm mt-1 hover:text-blue-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded-md"
                  >
                    Create your first audit
                  </Link>
                ) : (
                  <p className="text-slate-400 text-xs mt-1">
                    Audits appear here once a head auditor assigns you to one.
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-slate-500 text-sm font-medium">No audits match this filter.</p>
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className="text-blue-600 text-sm mt-1 hover:text-blue-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded-md"
                >
                  Clear filter
                </button>
              </>
            )}
          </motion.div>
        ) : (
          <motion.div
            key={filter}
            variants={container}
            initial="hidden"
            animate="show"
            className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden"
          >
            {sorted.map((project) => {
              const itemCounts = projectItemCounts[project.id] ?? { answered: 0, total: 0 }
              const compliancePct = complianceMap[project.id] ?? 0
              const guidelineNames = project.guidelineIds
                .map((gid) => guidelines.find((g) => g.id === gid)?.shortName)
                .filter(Boolean) as string[]
              const auditors = project.auditorIds
                .map((uid) => users.find((u) => u.id === uid))
                .filter(Boolean) as typeof users
              const headAuditor = users.find((u) => u.id === project.headAuditorId)

              return (
                <motion.div key={project.id} variants={rowVar}>
                  <Link
                    to={`/projects/${project.id}`}
                    className="flex items-center gap-5 px-6 py-5 hover:bg-slate-50 transition-colors group focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
                  >
                    <div
                      className={`w-9 h-9 rounded-lg ${platformColor(project.platform)} flex items-center justify-center shrink-0`}
                    >
                      <span className="text-white text-2xs font-bold">
                        {project.platform.slice(0, 2).toUpperCase()}
                      </span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <p className="text-base font-semibold text-slate-800 leading-tight truncate" title={project.name}>{project.name}</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        <span className="text-2xs text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md font-medium">
                          {project.platform}
                        </span>
                        {guidelineNames.map((name) => (
                          <span
                            key={name}
                            className="text-2xs text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md font-medium"
                          >
                            {name}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="hidden sm:block w-40 shrink-0">
                      <p className="text-xs text-slate-400 mb-1">{ownPartScores[project.id] ? 'Your part' : 'Compliance'}</p>
                      <ScoreBar pct={compliancePct} />
                    </div>

                    <div className="hidden sm:block w-24 shrink-0">
                      <p className="text-xs text-slate-400 mb-0.5">Progress</p>
                      <p className="text-xs text-slate-700 font-mono tabular-nums">
                        {itemCounts.answered}/{itemCounts.total} items
                      </p>
                    </div>

                    <div className="hidden lg:block w-20 shrink-0 text-right">
                      {project.dueDate ? (
                        <>
                          <p className="text-2xs text-slate-400">Due</p>
                          <p className="text-xs text-slate-600 font-medium">
                            {new Date(`${project.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                          </p>
                        </>
                      ) : (
                        <p className="text-2xs text-slate-300">n/a</p>
                      )}
                    </div>

                    <div className="hidden lg:flex items-center gap-1 w-20 shrink-0">
                      {headAuditor && <AuditorAvatar user={headAuditor} size="sm" />}
                      {auditors
                        .filter((u) => u.id !== project.headAuditorId)
                        .slice(0, 2)
                        .map((u) => (
                          <AuditorAvatar key={u.id} user={u} size="sm" />
                        ))}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <StatusBadge type="audit" status={project.status} />
                      <ArrowRight
                        size={14}
                        className="text-slate-300 group-hover:text-slate-500 transition-colors"
                      />
                    </div>
                  </Link>
                </motion.div>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}