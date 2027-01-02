import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { byLabel } from './accountOrder.js'
import { SUPABASE_IDS_PER_READ } from './config.js'
import { TestAccountLabelTakenError, type AppRepository } from './appRepository.js'
import type { AppChange, AppSource, AppStep, TestAccount } from './appTypes.js'
import { readAllRows, type DbResult, type Row } from './supabaseRepository.js'
import { dbCall, dbInsert } from './supabaseRetry.js'
import { dbSafe } from './dbText.js'

/** Postgres: invalid text representation, as when an id that is not a uuid is compared with a uuid column. */
const INVALID_TEXT_REPRESENTATION = '22P02'
/** Postgres: unique violation. On Evidence_Test_Account that is the (projectId, label) pair. */
const UNIQUE_VIOLATION = '23505'

/** A taken label as its own error, so the route can answer with the label sentence. */
function labelChecked<T>(op: string, res: DbResult<T>): DbResult<T> {
  if (res.error?.code === UNIQUE_VIOLATION) throw new TestAccountLabelTakenError(op)
  return res
}

/** Throws with the operation name. A message never carries a password ciphertext sent with the call. */
function unwrap<T>(op: string, res: DbResult<T>, secrets: string[] = []): T | null {
  if (!res.error) return res.data
  let message = res.error.message
  for (const secret of secrets) if (secret) message = message.split(secret).join('[redacted]')
  throw new Error(`${op}: ${message}`)
}

function required<T>(op: string, res: DbResult<T>, secrets: string[] = []): NonNullable<T> {
  const data = unwrap(op, res, secrets)
  if (data === null || data === undefined) throw new Error(`${op}: no row returned`)
  return data as NonNullable<T>
}

const toSource = (row: Row): AppSource => ({
  ...(row as AppSource),
  loginDomains: row.loginDomains ?? [],
  sharedFromProjectId: row.sharedFromProjectId ?? null,
  updatedBy: row.updatedBy ?? null,
})

// The sealed sign-in column is dropped here: it is read only through getSavedSignIn, never as part of an account.
const toAccount = ({ signInCiphertext: _signIn, ...row }: Row): TestAccount => ({
  ...(row as TestAccount),
  age: row.age ?? null,
  handles: row.handles ?? [],
  createdBy: row.createdBy ?? null,
  untouched: row.untouched === true,
  connection: row.connection ?? 'not_connected',
  connectionNote: row.connectionNote ?? null,
  connectionCheckedAt: row.connectionCheckedAt ?? null,
  passwordTriedAt: row.passwordTriedAt ?? null,
})

const toStep = (row: Row): AppStep => ({
  ...(row as AppStep),
  accountId: row.accountId ?? null,
  accountLabel: row.accountLabel ?? null,
  refusalReason: row.refusalReason ?? null,
  pageId: row.pageId ?? null,
})

const toChange = (row: Row): AppChange => ({
  ...(row as AppChange),
  accountId: row.accountId ?? null,
  saveControl: row.saveControl ?? null,
  restoreDetail: row.restoreDetail ?? null,
})

export function createSupabaseAppRepository(admin: SupabaseClient): AppRepository {
  /** The project's one row, new or replaced. */
  async function putSource(op: string, projectId: string, row: Pick<AppSource, 'appUrl' | 'loginDomains' | 'sharedFromProjectId' | 'updatedBy'>): Promise<AppSource> {
    const saved = await admin
      .from('Evidence_App_Source')
      .upsert({ projectId, ...row, updatedAt: new Date().toISOString() }, { onConflict: 'projectId' })
      .select('*')
      .single()
    return toSource(required(op, saved))
  }

  return {
    async getAppSource(projectId) {
      const row = unwrap(
        'getAppSource',
        await admin.from('Evidence_App_Source').select('*').eq('projectId', projectId).maybeSingle(),
      )
      return row ? toSource(row) : null
    },
    async saveAppSource(projectId, input, userId) {
      return putSource('saveAppSource', projectId, { appUrl: input.appUrl, loginDomains: input.loginDomains, sharedFromProjectId: null, updatedBy: userId })
    },
    async linkAppSource(projectId, holder, userId) {
      return putSource('linkAppSource', projectId, {
        appUrl: holder.appUrl,
        loginDomains: holder.loginDomains,
        sharedFromProjectId: holder.projectId,
        updatedBy: userId,
      })
    },
    async listSharingProjects(holderProjectId) {
      const rows = unwrap(
        'listSharingProjects',
        await admin.from('Evidence_App_Source').select('projectId').eq('sharedFromProjectId', holderProjectId),
      )
      return (rows ?? []).map((row: Row) => row.projectId as string)
    },

    async listTestAccounts(projectId) {
      const rows = unwrap(
        'listTestAccounts',
        await admin.from('Evidence_Test_Account').select('*').eq('projectId', projectId).order('label', { ascending: true }),
      )
      return (rows ?? []).map(toAccount).sort(byLabel)
    },
    async listAccountsOfProjects(projectIds) {
      if (projectIds.length === 0) return []
      const rows = unwrap('listAccountsOfProjects', await admin.from('Evidence_Test_Account').select('*').in('projectId', [...projectIds]))
      return (rows ?? []).map(toAccount).sort(byLabel)
    },
    async getTestAccount(id) {
      const res = await admin.from('Evidence_Test_Account').select('*').eq('id', id).maybeSingle()
      if (res.error?.code === INVALID_TEXT_REPRESENTATION) return null
      const row = unwrap('getTestAccount', res)
      return row ? toAccount(row) : null
    },
    async addTestAccount(input) {
      const row = required(
        'addTestAccount',
        labelChecked('addTestAccount', await admin.from('Evidence_Test_Account').insert(input).select('*').single()),
        [input.passwordCiphertext],
      )
      return toAccount(row)
    },
    async updateTestAccount(id, patch) {
      const row = required(
        'updateTestAccount',
        labelChecked(
          'updateTestAccount',
          await admin
            .from('Evidence_Test_Account')
            .update({ ...patch, updatedAt: new Date().toISOString() })
            .eq('id', id)
            .select('*')
            .single(),
        ),
        patch.passwordCiphertext ? [patch.passwordCiphertext] : [],
      )
      return toAccount(row)
    },
    async deleteTestAccount(id) {
      unwrap('deleteTestAccount', await admin.from('Evidence_Test_Account').delete().eq('id', id))
    },
    async claimPasswordTry(accountId, before, at) {
      const mine = admin.from('Evidence_Test_Account').update({ passwordTriedAt: at }).eq('id', accountId)
      const unchanged = before === null ? mine.is('passwordTriedAt', null) : mine.eq('passwordTriedAt', before)
      return (unwrap('claimPasswordTry', await unchanged.select('id')) ?? []).length > 0
    },
    async getSavedSignIn(accountId) {
      const res = await admin.from('Evidence_Test_Account').select('signInCiphertext').eq('id', accountId).maybeSingle()
      if (res.error?.code === INVALID_TEXT_REPRESENTATION) return null
      const row = unwrap('getSavedSignIn', res)
      return typeof row?.signInCiphertext === 'string' ? row.signInCiphertext : null
    },
    async setSavedSignIn(accountId, blob) {
      unwrap('setSavedSignIn', await admin.from('Evidence_Test_Account').update({ signInCiphertext: blob }).eq('id', accountId), blob ? [blob] : [])
    },

    async addStep(input) {
      const id = randomUUID()
      const row = required(
        'addStep',
        await dbInsert(
          'addStep',
          () => admin.from('Evidence_App_Step').insert(dbSafe({ ...input, id })).select('*').single(),
          () => admin.from('Evidence_App_Step').select('*').eq('id', id).single(),
        ),
      )
      return toStep(row)
    },
    async listSteps(runId, itemId) {
      // A run that saves the app's screens has more steps than one read gives back.
      const rows = await readAllRows('listSteps', (from, to) => {
        const steps = admin.from('Evidence_App_Step').select('*').eq('runId', runId)
        const wanted = itemId === undefined ? steps : steps.eq('itemId', itemId)
        return wanted.order('position', { ascending: true }).order('createdAt', { ascending: true }).order('id', { ascending: true }).range(from, to)
      })
      return rows.map(toStep)
    },

    async screenPageIds(pageIds) {
      const wanted = [...new Set(pageIds)]
      const groups = Array.from({ length: Math.ceil(wanted.length / SUPABASE_IDS_PER_READ) }, (_, i) => wanted.slice(i * SUPABASE_IDS_PER_READ, (i + 1) * SUPABASE_IDS_PER_READ))
      const rows = await Promise.all(
        groups.map((group) =>
          readAllRows('screenPageIds', (from, to) => admin.from('Evidence_App_Step').select('id,pageId').in('pageId', group).order('id', { ascending: true }).range(from, to)),
        ),
      )
      return [...new Set(rows.flat().map((row) => String(row.pageId)))]
    },

    async addChange(input) {
      const id = randomUUID()
      const row = required(
        'addChange',
        await dbInsert(
          'addChange',
          () => admin.from('Evidence_App_Change').insert(dbSafe({ ...input, id })).select('*').single(),
          () => admin.from('Evidence_App_Change').select('*').eq('id', id).single(),
        ),
      )
      return toChange(row)
    },
    async updateChange(id, patch) {
      const row = required(
        'updateChange',
        await dbCall('updateChange', () => admin.from('Evidence_App_Change').update(dbSafe(patch)).eq('id', id).select('*').single()),
      )
      return toChange(row)
    },
    async listLeftChanged(accountIds) {
      if (accountIds.length === 0) return []
      const rows = unwrap(
        'listLeftChanged',
        await admin.from('Evidence_App_Change').select('*').in('accountId', [...accountIds]).eq('restored', false).order('createdAt', { ascending: true }).order('id', { ascending: true }),
      )
      return (rows ?? []).map(toChange)
    },
    async hasChangesForAccount(accountId) {
      const rows = unwrap(
        'hasChangesForAccount',
        await admin.from('Evidence_App_Change').select('id').eq('accountId', accountId).limit(1),
      )
      return (rows ?? []).length > 0
    },
    async listChanges(runId, opts = {}) {
      let q = admin.from('Evidence_App_Change').select('*').eq('runId', runId)
      if (opts.itemId !== undefined) q = q.eq('itemId', opts.itemId)
      if (opts.unrestoredOnly) q = q.eq('restored', false)
      const rows = unwrap('listChanges', await q.order('createdAt', { ascending: true }).order('id', { ascending: true }))
      return (rows ?? []).map(toChange)
    },
  }
}
