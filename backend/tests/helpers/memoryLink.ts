// In-memory stand-in for the database side of linking one guideline into another.
import type { LinkFacts, LinkRepository, MergePlan } from '../../src/features/guidelineTracking/linkGuideline.js'
import type { MemoryTracking } from './memoryTracking.js'

export interface LinkGuideline {
  /** False makes it a project copy, not a library guideline. */
  library: boolean
  questions: number
  checklistVersions?: number
  openUpdate?: boolean
  projectCopies?: number
}

export interface MemoryLink {
  links: LinkRepository
  guidelines: Map<string, LinkGuideline & { name: string }>
  /** Rows of the tables that memoryTracking has no stand-in for, by guideline: change meanings, AI update runs, notices. */
  others: Array<{ table: string; guidelineId: string; versionId?: string }>
  merged: Array<{ fromId: string; intoId: string; plan: MergePlan }>
  failMerge: Error | null
}

export function createMemoryLink(tracking: MemoryTracking, guidelines: Record<string, LinkGuideline & { name: string }>): MemoryLink {
  const store = new Map(Object.entries(guidelines))
  const memory: MemoryLink = {
    guidelines: store,
    others: [],
    merged: [],
    failMerge: null,
    links: {
      async facts(id): Promise<LinkFacts | null> {
        const g = store.get(id)
        if (!g || !g.library) return null
        return { questionCount: g.questions, checklistVersions: g.checklistVersions ?? 0, openUpdate: g.openUpdate ?? false, projectCopies: g.projectCopies ?? 0 }
      },
      async listWithQuestions() {
        return [...store.entries()].filter(([, g]) => g.library && g.questions > 0).map(([guidelineId, g]) => ({ guidelineId, guidelineName: g.name, questionCount: g.questions }))
      },
      async merge(fromId, intoId, plan) {
        if (memory.failMerge) throw memory.failMerge
        memory.merged.push({ fromId, intoId, plan })
        const keep = new Map(plan.duplicates.map((d) => [d.id, d.keepId]))
        for (const d of plan.duplicates) tracking.versions.delete(d.id)
        for (const m of plan.moves) {
          const v = tracking.versions.get(m.id)!
          tracking.versions.set(m.id, { ...v, guidelineId: intoId, versionNo: m.versionNo, storagePath: m.storagePath })
        }
        const source = tracking.sources.get(fromId)
        if (source) { tracking.sources.delete(fromId); tracking.sources.set(intoId, { ...source, guidelineId: intoId }) }
        tracking.checks.forEach((c, i) => {
          if (c.guidelineId === fromId) tracking.checks[i] = { ...c, guidelineId: intoId, versionId: c.versionId && keep.has(c.versionId) ? keep.get(c.versionId)! : c.versionId }
        })
        for (const [id, f] of tracking.found) if (f.guidelineId === fromId) tracking.found.set(id, { ...f, guidelineId: intoId })
        memory.others = memory.others.map((o) => (o.guidelineId === fromId ? { ...o, guidelineId: intoId, versionId: o.versionId && keep.has(o.versionId) ? keep.get(o.versionId) : o.versionId } : o))
        store.delete(fromId)
      },
    },
  }
  return memory
}
