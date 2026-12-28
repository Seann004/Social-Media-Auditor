// In-memory stand-ins for the guideline tracking tables and document bucket.
import type {
  DocumentStore, GuidelineCheck, GuidelineSource, GuidelineVersion, TrackingRepository,
} from '../../src/features/guidelineTracking/repository.js'

import type { FoundPdf } from '../../src/features/guidelineTracking/foundPdfRepository.js'

export interface MemoryTracking {
  repo: TrackingRepository
  files: DocumentStore
  sources: Map<string, GuidelineSource>
  versions: Map<string, GuidelineVersion>
  checks: GuidelineCheck[]
  found: Map<string, FoundPdf>
  documents: Map<string, Buffer>
}

export function createMemoryTracking(guidelines: Record<string, string>): MemoryTracking {
  const sources = new Map<string, GuidelineSource>()
  const versions = new Map<string, GuidelineVersion>()
  const checks: GuidelineCheck[] = []
  const found = new Map<string, FoundPdf>()
  const documents = new Map<string, Buffer>()
  const newestFirst = (list: GuidelineVersion[]) => list.sort((a, b) => b.versionNo - a.versionNo)

  const repo: TrackingRepository = {
    getGuideline: async (id) => (guidelines[id] ? { guidelineId: id, guidelineName: guidelines[id] } : null),
    listGuidelines: async () => Object.entries(guidelines).map(([guidelineId, guidelineName]) => ({ guidelineId, guidelineName })),
    getSource: async (id) => sources.get(id) ?? null,
    listSources: async () => [...sources.values()],
    saveSource: async (source) => void sources.set(source.guidelineId, source),
    patchSource: async (id, patch) => {
      const source = sources.get(id)
      if (source) sources.set(id, { ...source, ...patch })
    },
    deleteSource: async (id) => void sources.delete(id),
    listDue: async (now) => [...sources.values()].filter((s) => s.nextCheckAt !== null && s.nextCheckAt <= now),
    claim: async (source, nextCheckAt) => {
      const current = sources.get(source.guidelineId)
      if (!current || current.nextCheckAt !== source.nextCheckAt) return false
      sources.set(source.guidelineId, { ...current, nextCheckAt })
      return true
    },
    listVersions: async (id) => newestFirst([...versions.values()].filter((v) => v.guidelineId === id)),
    listAllVersions: async () => newestFirst([...versions.values()]),
    listToFollowUp: async (before) => [...versions.values()].filter((v) => v.followedUpAt === null && v.createdAt < before),
    insertVersion: async (version) => {
      const taken = [...versions.values()].some((v) => v.guidelineId === version.guidelineId && v.versionNo === version.versionNo)
      if (taken) throw new Error('duplicate version number')
      versions.set(version.id, version)
    },
    patchVersion: async (id, patch) => {
      const version = versions.get(id)
      if (version) versions.set(id, { ...version, ...patch })
    },
    deleteVersion: async (id) => void versions.delete(id),
    addCheck: async (check) => void checks.unshift(check),
    listChecks: async (id, limit) => checks.filter((c) => c.guidelineId === id).slice(0, limit),

    listFound: async (id) => [...found.values()].filter((f) => f.guidelineId === id),
    listWaitingFound: async () => [...found.values()].filter((f) => f.status === 'waiting'),
    addFound: async (rows) => rows.forEach((row) => {
      if (![...found.values()].some((f) => f.guidelineId === row.guidelineId && f.url === row.url)) found.set(row.id, row)
    }),
    patchFound: async (id, patch) => {
      const row = found.get(id)
      if (row) found.set(id, { ...row, ...patch })
    },
    removeFound: async (guidelineId, which) => [...found.values()]
      .filter((f) => f.guidelineId === guidelineId && (which === 'all' || f.status === 'waiting' || f.status === 'seen_before'))
      .forEach((f) => found.delete(f.id)),
  }
  const files: DocumentStore = {
    save: async (path, bytes) => void documents.set(path, bytes),
    read: async (path) => {
      const bytes = documents.get(path)
      if (!bytes) throw new Error(`no file at ${path}`)
      return bytes
    },
    remove: async (paths) => paths.forEach((p) => documents.delete(p)),
    removeAllOf: async (guidelineId) => [...documents.keys()].filter((p) => p.startsWith(`${guidelineId}/`)).forEach((p) => documents.delete(p)),
  }
  return { repo, files, sources, versions, checks, found, documents }
}
