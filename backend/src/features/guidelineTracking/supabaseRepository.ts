import type { SupabaseClient } from '@supabase/supabase-js'
import { dbSafe } from '../evidence/dbText.js'
import { DOCUMENT_BUCKET } from './config.js'
import { createSupabaseFoundPdfs } from './supabaseFoundPdfs.js'
import type { DocumentStore, GuidelineCheck, GuidelineInfo, GuidelineSource, GuidelineVersion, TrackingRepository } from './repository.js'

const SOURCES = 'Guideline_Source'
const VERSIONS = 'Guideline_Version'
const CHECKS = 'Guideline_Check'
/** Supabase answers at most this many rows at a time. */
const PAGE_SIZE = 1000

/** The tables of migration 012 or 013 are not there yet. */
export class TrackingTablesMissingError extends Error {
  constructor() {
    super('Guideline tracking is not set up yet: run 012_guideline_tracking.sql and 013_guideline_follow_up.sql (backend/supabase/migrations) in the Supabase SQL editor.')
    this.name = 'TrackingTablesMissingError'
  }
}

export interface DbResult<T> {
  data: T | null
  error: { message: string; code?: string } | null
}

/** PostgREST: no such table, no such column. Postgres: undefined table, undefined column. */
const NO_TABLE = new Set(['PGRST205', 'PGRST204', '42P01', '42703'])
/** Postgres: the id is not a uuid, so it matches no row. */
const NOT_A_UUID = '22P02'

export function unwrap<T>(op: string, { data, error }: DbResult<T>): T | null {
  if (!error) return data
  if (NO_TABLE.has(error.code ?? '')) throw new TrackingTablesMissingError()
  if (error.code === NOT_A_UUID) return null
  throw new Error(`${op}: ${error.message}`)
}

export function createSupabaseTrackingRepository(db: SupabaseClient): TrackingRepository {
  return {
    ...createSupabaseFoundPdfs(db),

    async getGuideline(guidelineId) {
      const res = await db.from('Guideline').select('guidelineId, guidelineName').eq('guidelineId', guidelineId).is('projectId', null).maybeSingle()
      return unwrap('getGuideline', res)
    },

    async listGuidelines() {
      return unwrap<GuidelineInfo[]>('listGuidelines', await db.from('Guideline').select('guidelineId, guidelineName').is('projectId', null).order('guidelineName')) ?? []
    },

    async getSource(guidelineId) {
      return unwrap<GuidelineSource>('getSource', await db.from(SOURCES).select('*').eq('guidelineId', guidelineId).maybeSingle())
    },
    async listSources() {
      return unwrap<GuidelineSource[]>('listSources', await db.from(SOURCES).select('*')) ?? []
    },
    async saveSource(source) {
      unwrap('saveSource', await db.from(SOURCES).upsert(dbSafe(source), { onConflict: 'guidelineId' }))
    },
    async patchSource(guidelineId, patch) {
      unwrap('patchSource', await db.from(SOURCES).update(dbSafe(patch)).eq('guidelineId', guidelineId))
    },
    async deleteSource(guidelineId) {
      unwrap('deleteSource', await db.from(SOURCES).delete().eq('guidelineId', guidelineId))
    },
    async listDue(now) {
      return unwrap<GuidelineSource[]>('listDue', await db.from(SOURCES).select('*').lte('nextCheckAt', now).order('nextCheckAt')) ?? []
    },
    async claim(source, until) {
      const res = await db.from(SOURCES).update({ nextCheckAt: until }).eq('guidelineId', source.guidelineId).eq('nextCheckAt', source.nextCheckAt).select('guidelineId')
      return (unwrap<unknown[]>('claim', res) ?? []).length > 0
    },

    async listVersions(guidelineId) {
      const res = await db.from(VERSIONS).select('*').eq('guidelineId', guidelineId).order('versionNo', { ascending: false })
      return unwrap<GuidelineVersion[]>('listVersions', res) ?? []
    },
    async listAllVersions() {
      const all: GuidelineVersion[] = []
      for (let from = 0; ; from += PAGE_SIZE) {
        const res = await db.from(VERSIONS).select('*').order('versionNo', { ascending: false }).order('id').range(from, from + PAGE_SIZE - 1)
        const page = unwrap<GuidelineVersion[]>('listAllVersions', res) ?? []
        all.push(...page)
        if (page.length < PAGE_SIZE) return all
      }
    },
    async listToFollowUp(createdBefore) {
      const res = await db.from(VERSIONS).select('*').is('followedUpAt', null).lt('createdAt', createdBefore).order('createdAt')
      return unwrap<GuidelineVersion[]>('listToFollowUp', res) ?? []
    },
    async insertVersion(version) {
      unwrap('insertVersion', await db.from(VERSIONS).insert(dbSafe(version)))
    },
    async patchVersion(versionId, patch) {
      unwrap('patchVersion', await db.from(VERSIONS).update(dbSafe(patch)).eq('id', versionId))
    },
    async deleteVersion(versionId) {
      unwrap('deleteVersion', await db.from(VERSIONS).delete().eq('id', versionId))
    },

    async addCheck(check) {
      unwrap('addCheck', await db.from(CHECKS).insert(dbSafe(check)))
    },
    async listChecks(guidelineId, limit) {
      const res = await db.from(CHECKS).select('*').eq('guidelineId', guidelineId).order('checkedAt', { ascending: false }).limit(limit)
      return unwrap<GuidelineCheck[]>('listChecks', res) ?? []
    },
  }
}

export function createSupabaseDocumentStore(db: SupabaseClient): DocumentStore {
  const bucket = () => db.storage.from(DOCUMENT_BUCKET)
  return {
    async save(path, bytes) {
      const { error } = await bucket().upload(path, bytes, { contentType: 'application/pdf', upsert: true })
      if (error) throw new Error(`save ${path}: ${error.message}`)
    },
    async read(path) {
      const { data, error } = await bucket().download(path)
      if (error || !data) throw new Error(`read ${path}: ${error?.message ?? 'no file'}`)
      return Buffer.from(await data.arrayBuffer())
    },
    async remove(paths) {
      if (paths.length === 0) return
      const { error } = await bucket().remove([...paths])
      if (error) throw new Error(`remove: ${error.message}`)
    },
    async removeAllOf(guidelineId) {
      for (;;) {
        const { data, error } = await bucket().list(guidelineId, { limit: PAGE_SIZE })
        if (error) throw new Error(`list ${guidelineId}: ${error.message}`)
        if (!data || data.length === 0) return
        const removed = await bucket().remove(data.map((file) => `${guidelineId}/${file.name}`))
        if (removed.error) throw new Error(`remove: ${removed.error.message}`)
        if (data.length < PAGE_SIZE) return
      }
    },
  }
}
