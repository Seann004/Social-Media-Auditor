import type { SupabaseClient } from '@supabase/supabase-js'
import type { LinkFacts, LinkRepository } from './linkGuideline.js'
import { unwrap } from './supabaseRepository.js'
import { TrackingError } from './trackingError.js'

/** PostgREST: no function with this name, because migration 021 has not been run. */
const NO_FUNCTION = 'PGRST202'

/** Counts rows without reading them. */
async function count(op: string, query: PromiseLike<{ count: number | null; error: { message: string; code?: string } | null }>): Promise<number> {
  const { count: n, error } = await query
  unwrap(op, { data: null, error })
  return n ?? 0
}

export function createSupabaseLinkRepository(db: SupabaseClient): LinkRepository {
  const head = { count: 'exact' as const, head: true }

  async function libraryChecklists(guidelineId: string): Promise<string[]> {
    const rows = unwrap('read the checklist', await db.from('Checklist').select('checklistId').eq('guidelineId', guidelineId).is('projectId', null)) as Array<{ checklistId: string }> | null
    return (rows ?? []).map((r) => r.checklistId)
  }

  async function questionCount(guidelineId: string): Promise<number> {
    const ids = await libraryChecklists(guidelineId)
    if (ids.length === 0) return 0
    return count('count the questions', db.from('Checklist_Item').select('itemId', head).in('checklistId', ids))
  }

  return {
    async facts(guidelineId): Promise<LinkFacts | null> {
      const row = unwrap('read the guideline', await db.from('Guideline').select('projectId').eq('guidelineId', guidelineId).maybeSingle()) as { projectId: string | null } | null
      if (!row || row.projectId !== null) return null
      const [questions, versions, open, copies, projectChecklists] = await Promise.all([
        questionCount(guidelineId),
        count('count the checklist versions', db.from('Checklist_Version').select('id', head).eq('guidelineId', guidelineId)),
        count('look for an open AI update', db.from('Checklist_Update').select('id', head).eq('guidelineId', guidelineId).in('status', ['running', 'review'])),
        count('count the project copies', db.from('Guideline').select('guidelineId', head).eq('originalGuidelineId', guidelineId)),
        count('count the project checklists', db.from('Checklist').select('checklistId', head).eq('guidelineId', guidelineId).not('projectId', 'is', null)),
      ])
      return { questionCount: questions, checklistVersions: versions, openUpdate: open > 0, projectCopies: copies + projectChecklists }
    },

    async listWithQuestions() {
      const rows = unwrap('list the library', await db.from('Guideline').select('guidelineId, guidelineName').is('projectId', null)) as Array<{ guidelineId: string; guidelineName: string }> | null
      const counted = await Promise.all((rows ?? []).map(async (g) => ({ ...g, questionCount: await questionCount(g.guidelineId) })))
      return counted.filter((g) => g.questionCount > 0)
    },

    async merge(fromId, intoId, plan) {
      const { error } = await db.rpc('link_guideline', {
        p_from: fromId,
        p_into: intoId,
        p_duplicates: plan.duplicates,
        p_moves: plan.moves.map(({ id, versionNo, storagePath }) => ({ id, versionNo, storagePath })),
      })
      if (!error) return
      if (error.code === NO_FUNCTION) throw new TrackingError(503, 'Linking is not set up yet: run 021_link_guideline.sql (backend/supabase/migrations) in the Supabase SQL editor.')
      // The function checks the rules again; its message is written for the person.
      if (error.code === 'P0001') throw new TrackingError(409, error.message)
      throw new Error(`link the guideline: ${error.message}`)
    },
  }
}
