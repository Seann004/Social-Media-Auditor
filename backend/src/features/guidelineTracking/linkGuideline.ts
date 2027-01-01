import type { DocumentStore, GuidelineVersion, TrackingRepository } from './repository.js'
import { TrackingError } from './trackingError.js'

/** What linking needs to know about a library guideline. */
export interface LinkFacts {
  questionCount: number
  /** Saved checklist versions and an unsaved draft. */
  checklistVersions: number
  /** An AI checklist update running or waiting for review. */
  openUpdate: boolean
  /** Projects that use a copy of it. */
  projectCopies: number
}

export interface MergePlan {
  /** Versions whose text the target already has, at the same place in its history: the target's copy is kept. */
  duplicates: Array<{ id: string; keepId: string }>
  /** Versions that move, with their number and file path at the target. */
  moves: Array<{ id: string; versionNo: number; storagePath: string; oldPath: string }>
}

export interface LinkRepository {
  /** Null for an unknown guideline and for a project's copy. */
  facts(guidelineId: string): Promise<LinkFacts | null>
  /** Library guidelines that have questions. */
  listWithQuestions(): Promise<Array<{ guidelineId: string; guidelineName: string; questionCount: number }>>
  /** In one step: moves the versions and everything tracked onto the target, and deletes the empty guideline. */
  merge(fromId: string, intoId: string, plan: MergePlan): Promise<void>
}

export interface LinkCandidate {
  guidelineId: string
  guidelineName: string
  questionCount: number
  /** This guideline's version numbers whose PDF the candidate has too. */
  samePdfs: number[]
}

export interface GuidelineLink {
  candidates(guidelineId: string): Promise<{ blocked: string | null; candidates: LinkCandidate[] }>
  link(fromId: string, intoId: string): Promise<void>
}

const oldestFirst = (versions: readonly GuidelineVersion[]) => [...versions].sort((a, b) => a.versionNo - b.versionNo)

/**
 * The target keeps its own copy of the start both histories share. Every later version moves after the target's
 * versions, also one whose text came back from an earlier edition: a text is not unique within a guideline.
 */
export function planMerge(from: readonly GuidelineVersion[], into: readonly GuidelineVersion[], intoId: string): MergePlan {
  const mine = oldestFirst(from)
  const theirs = oldestFirst(into)
  let shared = 0
  while (shared < mine.length && shared < theirs.length && mine[shared].textHash === theirs[shared].textHash) shared++
  const last = theirs.reduce((max, v) => Math.max(max, v.versionNo), 0)
  return {
    duplicates: mine.slice(0, shared).map((v, i) => ({ id: v.id, keepId: theirs[i].id })),
    moves: mine.slice(shared).map((v, i) => ({ id: v.id, versionNo: last + i + 1, storagePath: `${intoId}/${v.id}.pdf`, oldPath: v.storagePath })),
  }
}

/** Why this guideline cannot be linked into another one, whichever it is. Null when it can. */
function blockedReason(facts: LinkFacts | null): TrackingError | null {
  if (!facts) return new TrackingError(404, 'This guideline is not in the library.')
  if (facts.questionCount > 0) return new TrackingError(409, 'This guideline has its own questions. Only a guideline without questions can be linked to a library checklist.')
  if (facts.checklistVersions > 0) return new TrackingError(409, 'This guideline has a checklist version or an unsaved draft. Discard the draft first.')
  if (facts.openUpdate) return new TrackingError(409, 'An AI update of this checklist is running or waiting for review. Finish or discard it first.')
  if (facts.projectCopies > 0) return new TrackingError(409, 'This guideline is used by a project, so it cannot be merged away.')
  return null
}

/** An admin moves a guideline without questions onto a library guideline that has them: PDFs, tracking and history. */
export function createGuidelineLink({ repo, files, links }: { repo: TrackingRepository; files: DocumentStore; links: LinkRepository }): GuidelineLink {
  async function assertLinkable(fromId: string, intoId: string): Promise<void> {
    const blocked = blockedReason(await links.facts(fromId))
    if (blocked) throw blocked
    if (fromId === intoId) throw new TrackingError(409, 'A guideline cannot be linked to itself.')
    const target = await links.facts(intoId)
    if (!target) throw new TrackingError(404, 'The chosen guideline is not in the library. Reload the page.')
    if (target.questionCount === 0) throw new TrackingError(409, 'The chosen guideline has no questions.')
    if (target.openUpdate) throw new TrackingError(409, 'An AI update of the chosen checklist is running or waiting for review. Finish or discard it first.')
    if (await repo.getSource(intoId)) throw new TrackingError(409, 'The chosen guideline already tracks a web address.')
  }

  async function copyFiles(plan: MergePlan): Promise<void> {
    const copied: string[] = []
    try {
      for (const move of plan.moves) {
        await files.save(move.storagePath, await files.read(move.oldPath))
        copied.push(move.storagePath)
      }
    } catch (err) {
      await files.remove(copied).catch(() => undefined)
      throw err
    }
  }

  return {
    async candidates(guidelineId) {
      const [facts, withQuestions, sources, mine, all] = await Promise.all([
        links.facts(guidelineId), links.listWithQuestions(), repo.listSources(), repo.listVersions(guidelineId), repo.listAllVersions(),
      ])
      const tracked = new Set(sources.map((s) => s.guidelineId))
      const candidates = withQuestions
        .filter((g) => g.guidelineId !== guidelineId && !tracked.has(g.guidelineId))
        .map((g) => {
          const texts = new Set(all.filter((v) => v.guidelineId === g.guidelineId).map((v) => v.textHash))
          return { ...g, samePdfs: oldestFirst(mine).filter((v) => texts.has(v.textHash)).map((v) => v.versionNo) }
        })
        .sort((a, b) => b.samePdfs.length - a.samePdfs.length || a.guidelineName.localeCompare(b.guidelineName))
      return { blocked: blockedReason(facts)?.message ?? null, candidates }
    },

    async link(fromId, intoId) {
      await assertLinkable(fromId, intoId)
      const [from, into] = await Promise.all([repo.listVersions(fromId), repo.listVersions(intoId)])
      const plan = planMerge(from, into, intoId)
      await copyFiles(plan)
      try {
        await links.merge(fromId, intoId, plan)
      } catch (err) {
        await files.remove(plan.moves.map((m) => m.storagePath)).catch(() => undefined)
        throw err
      }
      // The database no longer points at the old files; a file left behind only takes space.
      const old = [...plan.moves.map((m) => m.oldPath), ...from.filter((v) => plan.duplicates.some((d) => d.id === v.id)).map((v) => v.storagePath)]
      await files.remove(old).catch((err: unknown) => {
        console.error(`[guideline-tracking] Linked ${fromId} into ${intoId}, but could not remove its old files:`, err instanceof Error ? err.message : err)
      })
    },
  }
}
