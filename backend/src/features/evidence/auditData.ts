import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '../../config/supabaseAdmin.js'
import type { DbAuditResult, DbChecklistItem } from '../../services/dbService.js'
import type { ChecklistItemStatus, SubmissionStatus } from '../../types/index.js'
import type { OwnPart } from '../assignments/access.js'
import { buildGroups, type GroupEdge } from '../../services/mappingGroups.js'
import type { AssessItem } from './assess.js'
import type { AnswerStatus } from './types.js'

export interface AnswerRow {
  itemId: string
  userId: string
  guidelineId: string
  result: ChecklistItemStatus
  notes: string | null
  findings: string | null
  /** An audit filled it in, and no auditor has kept or changed it yet. */
  filledByAi: boolean
}

export interface AppliedAnswer {
  itemId: string
  status: AnswerStatus
  findings: string | null
  evidenceImages: EvidenceImage[]
}

export interface EvidenceImage {
  url: string
  name: string
}

export interface ApplyAnswerInput {
  projectId: string
  itemId: string
  userId: string
  guidelineId: string
  result: AnswerStatus
  /** Notes the auditor typed and had not saved: used instead of their stored notes. */
  notes?: string
  /**
   * Findings the auditor typed and had not saved, in place of their stored text. Ignored when blank.
   */
  typedFindings?: string
  /** Accept only: used when the auditor has written no findings on the item. */
  findingsIfEmpty?: string
  /** Accept only: added after the auditor's own photos, unless they have them already. */
  addImages?: EvidenceImage[]
  /** Override only: what an earlier accept put on the answer, taken out of it. Findings the auditor changed are their own. */
  withoutAi?: { findings: string[]; imageNamePrefix: string }
}

export type { OwnPart }

export type ProjectAccess = 'head_auditor' | 'auditor'

export interface ProjectInfo {
  projectId: string
  title: string
  platform: string
  headAuditorId: string | null
}

/** Everything the evidence feature reads from, or writes to, the audit tables. */
export interface AuditData {
  listChecklistItems(projectId: string): Promise<AssessItem[]>
  listAnswers(projectId: string): Promise<AnswerRow[]>
  getPlatform(projectId: string): Promise<string>
  /** Null when the project is gone. */
  getProjectInfo(projectId: string): Promise<ProjectInfo | null>
  /** Every project of this head auditor on this platform, whatever the capitals of its name. */
  listSiblingProjects(headAuditorId: string, platform: string): Promise<ProjectInfo[]>
  /** Groups of this project's checklist items that an admin linked as the same requirement. Optional: without it every item is assessed. */
  listDuplicateGroups?(projectId: string): Promise<string[][]>
  getProjectAccess(projectId: string, userId: string, role: string): Promise<ProjectAccess | null>
  getSubmissionStatus(projectId: string): Promise<SubmissionStatus | null>
  /** What of the project this person does. Optional: without it every person has every item. */
  getOwnPart?(projectId: string, userId: string): Promise<OwnPart>
  /** Moves a draft project to "in progress". Any other stays as it is. */
  activateProject(projectId: string): Promise<void>
  /** Saves the answer of this auditor. No other auditor's answer to the item is read or changed. */
  applyAnswer(input: ApplyAnswerInput): Promise<AppliedAnswer>
}

export interface AuditDb {
  activateProject(projectId: string): Promise<void>
  fetchProjectChecklistItems(projectId: string): Promise<DbChecklistItem[]>
  fetchAuditResults(projectId: string): Promise<DbAuditResult[]>
  upsertAuditResult(
    projectId: string,
    itemId: string,
    userId: string,
    guidelineId: string,
    result: ChecklistItemStatus,
    notes?: string,
  ): Promise<unknown>
}

export interface AuditDataOptions {
  /** For tests. Defaults to the existing database service, loaded on first use. */
  db?: () => Promise<AuditDb>
  /** For tests. Defaults to the service-role client. */
  client?: () => SupabaseClient | null
}

/**
 * The database service builds its client when it is first imported, and that fails without the
 * anon key. Loading it on first use keeps a server that does not use this feature from needing it.
 */
const loadDbService = (): Promise<AuditDb> => import('../../services/dbService.js')

function adminClient(opts: AuditDataOptions): SupabaseClient {
  const client = (opts.client ?? getSupabaseAdmin)()
  if (!client) throw new Error('The Supabase service key is not configured.')
  return client
}

interface ResultRow {
  resultId: string
  notes: string | null
  findings: string | null
  evidenceImages: EvidenceImage[] | null
}

/** The auditor's photos after an accept: their own first, then the new ones they don't have yet (by name). */
function imagesWith(own: readonly EvidenceImage[], added: readonly EvidenceImage[]): EvidenceImage[] {
  const existingNames = new Set(own.map((m) => m.name))
  const fresh = added.filter((image, i) => !existingNames.has(image.name) && added.findIndex((a) => a.name === image.name) === i)
  return [...own, ...fresh]
}

/** Postgres: invalid text representation, as for an id that is not a uuid. Such an id matches no project. */
const INVALID_TEXT_REPRESENTATION = '22P02'

interface ProjectRow {
  projectId: string
  projectTitle: string
  smPlatform: string | null
  headAuditorId: string | null
}

/** Only the two values the generator writes; an item from before that, or with anything else, says nothing. */
function evidenceSourceOf(value: string | null | undefined): AssessItem['evidenceSource'] {
  return value === 'product' || value === 'documents' ? value : undefined
}

const PROJECT_INFO = 'projectId, projectTitle, smPlatform, headAuditorId'
const platformKey = (name: string): string => name.trim().toLowerCase()

function toProjectInfo(row: ProjectRow): ProjectInfo {
  return { projectId: row.projectId, title: row.projectTitle, platform: row.smPlatform ?? '', headAuditorId: row.headAuditorId }
}

function noAccessOrThrow(error: { message: string; code?: string }): null {
  if (error.code === INVALID_TEXT_REPRESENTATION) return null
  throw new Error(`Could not check project access: ${error.message}`)
}

export function createAuditData(opts: AuditDataOptions = {}): AuditData {
  const db = () => (opts.db ?? loadDbService)()

  async function projectRow(projectId: string, columns: string, what: string): Promise<Record<string, unknown>> {
    const { data, error } = await adminClient(opts).from('Audit_Project').select(columns).eq('projectId', projectId).maybeSingle()
    if (error) throw new Error(`Could not read the project ${what}: ${error.message}`)
    if (!data) throw new Error(`The project ${what} could not be read: the project was not found.`)
    return data as unknown as Record<string, unknown>
  }

  return {
    async listChecklistItems(projectId) {
      const items = await (await db()).fetchProjectChecklistItems(projectId)
      return items.map((i) => ({
        id: i.itemId,
        guidelineId: i.guidelineId,
        category: i.category,
        name: i.itemName,
        text: i.itemDescription,
        helpText: i.helpText,
        evidenceSource: evidenceSourceOf(i.evidenceSource),
      }))
    },

    async activateProject(projectId) {
      await (await db()).activateProject(projectId)
    },

    async listDuplicateGroups(projectId) {
      const client = adminClient(opts)
      const { data: checklists, error: clError } = await client.from('Checklist').select('checklistId').eq('projectId', projectId)
      if (clError) throw new Error(`Could not read the project checklists: ${clError.message}`)
      const checklistIds = ((checklists ?? []) as { checklistId: string }[]).map((c) => c.checklistId)
      if (checklistIds.length === 0) return []
      const { data: items, error: itemError } = await client
        .from('Checklist_Item')
        .select('itemId, originalItemId')
        .in('checklistId', checklistIds)
        .not('category', 'like', '__deactivated__%')
        .not('originalItemId', 'is', null)
      if (itemError) throw new Error(`Could not read the project items: ${itemError.message}`)
      const projectItemOf = new Map(((items ?? []) as { itemId: string; originalItemId: string }[]).map((i) => [i.originalItemId.toLowerCase(), i.itemId]))
      if (projectItemOf.size < 2) return []
      const { data: links, error: linkError } = await client
        .from('Item_Mapping')
        .select('itemIdA, itemIdB, relation, status')
        .in('status', ['confirmed', 'rejected'])
      if (linkError) throw new Error(`Could not read the item links: ${linkError.message}`)
      const rows = (links ?? []) as (GroupEdge & { status: string })[]
      return buildGroups(rows.filter((r) => r.status === 'confirmed' && r.relation === 'equivalent'), rows.filter((r) => r.status === 'rejected'))
        .map((group) => group.flatMap((id) => projectItemOf.get(id) ?? []))
        .filter((group) => group.length >= 2)
    },

    async listAnswers(projectId) {
      const rows = await (await db()).fetchAuditResults(projectId)
      return rows.map((r) => ({
        itemId: r.itemId,
        userId: r.userId,
        guidelineId: r.guidelineId,
        result: r.result,
        notes: r.notes,
        findings: r.findings,
        filledByAi: r.filledByAi,
      }))
    },

    async getPlatform(projectId) {
      const row = await projectRow(projectId, 'smPlatform', 'platform')
      return String(row.smPlatform ?? '')
    },

    async getProjectInfo(projectId) {
      const { data, error } = await adminClient(opts).from('Audit_Project').select(PROJECT_INFO).eq('projectId', projectId).maybeSingle()
      if (error && error.code !== INVALID_TEXT_REPRESENTATION) throw new Error(`Could not read the project: ${error.message}`)
      return data ? toProjectInfo(data as ProjectRow) : null
    },

    async listSiblingProjects(headAuditorId, platform) {
      const { data, error } = await adminClient(opts).from('Audit_Project').select(PROJECT_INFO).eq('headAuditorId', headAuditorId)
      if (error) throw new Error(`Could not list the projects: ${error.message}`)
      return ((data ?? []) as ProjectRow[]).map(toProjectInfo).filter((project) => platformKey(project.platform) === platformKey(platform))
    },

    async getProjectAccess(projectId, userId, role) {
      const client = adminClient(opts)
      if (role === 'head_auditor') {
        const { data, error } = await client
          .from('Audit_Project')
          .select('projectId')
          .eq('projectId', projectId)
          .eq('headAuditorId', userId)
          .maybeSingle()
        if (error) return noAccessOrThrow(error)
        return data ? 'head_auditor' : null
      }
      if (role === 'auditor') {
        const { data, error } = await client
          .from('Project_Member')
          .select('userId')
          .eq('projectId', projectId)
          .eq('userId', userId)
          .maybeSingle()
        if (error) return noAccessOrThrow(error)
        return data ? 'auditor' : null
      }
      return null
    },

    async getSubmissionStatus(projectId) {
      const { data, error } = await adminClient(opts)
        .from('Audit_Project')
        .select('submissionStatus')
        .eq('projectId', projectId)
        .maybeSingle()
      if (error) throw new Error(`Could not read the submission status: ${error.message}`)
      return data ? ((data as { submissionStatus: SubmissionStatus }).submissionStatus ?? null) : null
    },

    async getOwnPart(projectId, userId) {
      // Loaded on first use, as the database service is.
      const { readOwnPart } = await import('../assignments/storedAccess.js')
      return readOwnPart(projectId, userId)
    },

    async applyAnswer(input) {
      const { projectId, itemId, userId, guidelineId, result } = input
      const client = adminClient(opts)

      const readOwn = async (columns: string, what: string): Promise<ResultRow | undefined> => {
        const read = await client.from('Audit_Result').select(columns).eq('projectId', projectId).eq('itemId', itemId).eq('userId', userId)
        if (read.error) throw new Error(`Could not read the ${what} for the item: ${read.error.message}`)
        return ((read.data ?? []) as unknown as ResultRow[])[0]
      }

      // The auditor's notes, so the upsert does not blank them.
      const before = await readOwn('resultId,notes', 'notes')
      await (await db()).upsertAuditResult(projectId, itemId, userId, guidelineId, result, input.notes ?? before?.notes ?? '')

      // Read after the upsert, which may have made an earlier answer of the AI the auditor's own.
      const own = await readOwn('resultId,findings,evidenceImages', 'findings and photos')
      const storedFindings = own?.findings ?? null
      const storedImages = own?.evidenceImages ?? []
      const { withoutAi } = input
      const isTheAis = (text: string | null | undefined) => !!text && !!withoutAi?.findings.some((reason) => reason.trim() === text.trim())
      const typed = isTheAis(input.typedFindings) ? undefined : input.typedFindings
      const ownFindings = isTheAis(storedFindings) ? null : storedFindings
      const ownImages = withoutAi ? storedImages.filter((image) => !image.name.startsWith(withoutAi.imageNamePrefix)) : storedImages
      const findings = [typed, ownFindings, input.findingsIfEmpty].find((text) => text?.trim()) ?? ownFindings
      const evidenceImages = imagesWith(ownImages, input.addImages ?? [])

      const patch = {
        ...(findings !== storedFindings ? { findings } : {}),
        ...(evidenceImages.length !== storedImages.length ? { evidenceImages } : {}),
      }
      if (Object.keys(patch).length > 0) {
        const { error } = await client.from('Audit_Result').update(patch).eq('projectId', projectId).eq('itemId', itemId).eq('userId', userId)
        if (error) throw new Error(`Could not save the answer for the item: ${error.message}`)
      }
      // Findings taken out come back as an empty text: null would leave the page's box as it is.
      return { itemId, status: result, findings: findings ?? (storedFindings !== null ? '' : null), evidenceImages }
    },
  }
}
