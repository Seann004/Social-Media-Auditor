import { beforeEach, describe, expect, it } from 'vitest'
import { createAuditData, type AuditDb } from '../../../../src/features/evidence/auditData.js'
import { answer, coreWorld, P, PG, PI1, U } from '../../../fixtures/coreWorld.js'
import { AI_REASON, heldAnswer } from '../../../fixtures/filledAnswers.js'
import { afterNext, failNext, resetTables, supabase, tables } from '../../../helpers/fakeSupabase.js'

interface Row {
  [key: string]: unknown
}

/** A just-enough Supabase client: from().select().eq()...eq().maybeSingle(). */
function fakeClient(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: [string, unknown][] = []
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          filters.push([column, value])
          return query
        },
        async maybeSingle() {
          const row = (tables[table] ?? []).find((r) => filters.every(([c, v]) => r[c] === v))
          return { data: row ?? null, error: null }
        },
      }
      return query
    },
  } as never
}

const db: AuditDb = {
  activateProject: async () => undefined,
  upsertAuditResult: async () => ({}),
  fetchProjectChecklistItems: async () => [
    {
      itemId: 'i1',
      guidelineId: 'g1',
      category: 'Privacy',
      itemDescription: 'Are accounts private?',
      severity: 'major',
      reference: '1.1',
      itemName: 'Private accounts',
      itemCode: null,
      rowType: null,
      helpText: 'Check defaults',
      verbatimClauseText: null,
      answerOptions: null,
    },
  ],
  fetchAuditResults: async () => [
    {
      resultId: 'r1',
      projectId: 'p1',
      itemId: 'i1',
      userId: 'u1',
      guidelineId: 'g1',
      result: 'compliant',
      notes: 'n',
      findings: null,
      timeSubmitted: 't',
      filledByAi: false,
    },
  ],
}

describe('createAuditData', () => {
  it('maps checklist items and answers into the shapes the runner uses', async () => {
    const audit = createAuditData({ db: async () => db, client: () => fakeClient({}) })

    expect(await audit.listChecklistItems('p1')).toEqual([
      { id: 'i1', guidelineId: 'g1', category: 'Privacy', name: 'Private accounts', text: 'Are accounts private?', helpText: 'Check defaults' },
    ])
    expect(await audit.listAnswers('p1')).toEqual([
      { itemId: 'i1', userId: 'u1', guidelineId: 'g1', result: 'compliant', notes: 'n', findings: null, filledByAi: false },
    ])
  })

  it("tells which items the product shows and which need the provider's documents, and nothing where that isn't known", async () => {
    const [known] = await db.fetchProjectChecklistItems('p1')
    const items = ['product', 'documents', null, undefined, 'something else'].map((evidenceSource) => ({ ...known, evidenceSource }))
    const audit = createAuditData({ db: async () => ({ ...db, fetchProjectChecklistItems: async () => items }), client: () => fakeClient({}) })

    expect((await audit.listChecklistItems('p1')).map((i) => i.evidenceSource)).toEqual(['product', 'documents', undefined, undefined, undefined])
  })

  it('reads access: the head auditor of the project, an assigned auditor, and nobody else', async () => {
    const audit = createAuditData({
      db: async () => db,
      client: () =>
        fakeClient({
          Audit_Project: [{ projectId: 'p1', headAuditorId: 'head' }],
          Project_Member: [
            { projectId: 'p1', userId: 'aud' },
            { projectId: 'p1', userId: 'adm' },
          ],
        }),
    })

    expect(await audit.getProjectAccess('p1', 'head', 'head_auditor')).toBe('head_auditor')
    expect(await audit.getProjectAccess('p1', 'other', 'head_auditor')).toBeNull()
    expect(await audit.getProjectAccess('p1', 'aud', 'auditor')).toBe('auditor')
    expect(await audit.getProjectAccess('p1', 'stranger', 'auditor')).toBeNull()
    expect(await audit.getProjectAccess('p1', 'head', 'admin')).toBeNull()
    // An admin is no member of the audit, even if a membership row exists for them.
    expect(await audit.getProjectAccess('p1', 'adm', 'admin')).toBeNull()
  })

  it('reads the platform and submission status from the project, and null when the project is gone', async () => {
    const audit = createAuditData({
      db: async () => db,
      client: () => fakeClient({ Audit_Project: [{ projectId: 'p1', smPlatform: 'TikTok', submissionStatus: 'pending_review' }] }),
    })

    expect(await audit.getPlatform('p1')).toBe('TikTok')
    expect(await audit.getSubmissionStatus('p1')).toBe('pending_review')
    expect(await audit.getSubmissionStatus('gone')).toBeNull()
    await expect(audit.getPlatform('gone')).rejects.toThrow(/project/i)
  })

  it('says so when the service key is missing, only when it is used', async () => {
    const audit = createAuditData({ db: async () => db, client: () => null })
    await expect(audit.getProjectAccess('p1', 'u', 'auditor')).rejects.toThrow(/service/i)
  })
})

describe('the projects an account can serve', () => {
  const project = (projectId: string, smPlatform: string, headAuditorId: string | null = 'head-1') => ({ projectId, projectTitle: `Audit ${projectId}`, smPlatform, headAuditorId, projectStatus: 'draft' })
  const audit = createAuditData({ db: async () => db, client: () => supabase as never })

  beforeEach(() => {
    resetTables({ Audit_Project: [project('p1', 'Instagram'), project('p2', ' instagram '), project('p3', 'TikTok'), project('p4', 'Instagram', 'head-2'), project('p5', 'Instagram', null)] })
  })

  it("gives a project's title, platform and head auditor, and null when it is gone", async () => {
    expect(await audit.getProjectInfo('p1')).toEqual({ projectId: 'p1', title: 'Audit p1', platform: 'Instagram', headAuditorId: 'head-1' })
    expect(await audit.getProjectInfo('p5')).toMatchObject({ headAuditorId: null })
    expect(await audit.getProjectInfo('gone')).toBeNull()
  })

  it('takes an id that is not a uuid for a project that is gone, and says so when the read fails', async () => {
    failNext('Audit_Project', 'select', { message: 'invalid input syntax for type uuid', code: '22P02' })
    expect(await audit.getProjectInfo('nonsense')).toBeNull()
    failNext('Audit_Project')
    await expect(audit.getProjectInfo('p1')).rejects.toThrow('Could not read the project: database unavailable')
  })

  it('lists the projects of one head auditor on one platform, whatever its capitals and spaces', async () => {
    const siblings = await audit.listSiblingProjects('head-1', 'INSTAGRAM')
    expect(siblings.map((p) => p.projectId)).toEqual(['p1', 'p2'])
    expect(siblings[0]).toEqual({ projectId: 'p1', title: 'Audit p1', platform: 'Instagram', headAuditorId: 'head-1' })
  })

  it("never lists another head auditor's projects, and says so when the read fails", async () => {
    expect((await audit.listSiblingProjects('head-2', 'Instagram')).map((p) => p.projectId)).toEqual(['p4'])
    failNext('Audit_Project')
    await expect(audit.listSiblingProjects('head-1', 'Instagram')).rejects.toThrow('Could not list the projects: database unavailable')
  })
})

describe('activateProject', () => {
  it('moves the project along as the project page does, and says so when that fails', async () => {
    const moved: string[] = []
    const audit = createAuditData({ db: async () => ({ ...db, activateProject: async (id) => void moved.push(id) }) })
    await audit.activateProject('p1')
    expect(moved).toEqual(['p1'])
    const failing = createAuditData({ db: async () => ({ ...db, activateProject: async () => Promise.reject(new Error('database unavailable')) }) })
    await expect(failing.activateProject('p1')).rejects.toThrow('database unavailable')
  })
})

describe('answers the AI fills in', () => {
  const audit = createAuditData({ db: async () => db, client: () => supabase as never })
  const NEW = { url: 'https://store.test/b.png', name: 'AI evidence b.png' }
  const input = { projectId: P, itemId: PI1, guidelineId: PG, holderId: U.head, result: 'non_compliant' as const, findings: 'It is off.', images: [NEW], replacing: null }
  const rows = () => tables.Audit_Result

  beforeEach(() => resetTables(coreWorld()))

  it('listAnswers says which answers are the AI’s', async () => {
    const [mine] = await db.fetchAuditResults('p1')
    const marked = createAuditData({ db: async () => ({ ...db, fetchAuditResults: async () => [{ ...mine, filledByAi: true }] }) })
    expect((await marked.listAnswers('p1'))[0].filledByAi).toBe(true)
  })

  it('writes a new answer under the holder, with its reason and pictures', async () => {
    expect(await audit.fillAnswer(input)).toBe(true)
    expect(rows()).toEqual([expect.objectContaining({ projectId: P, itemId: PI1, userId: U.head, guidelineId: PG, result: 'non_compliant', notes: null, findings: 'It is off.', evidenceImages: [NEW], timeSubmitted: expect.any(String) })])
  })

  it.each([
    ['is there already', () => { tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant')) }],
    ['arrives at that very moment', () => afterNext('Audit_Result', 'insert', () => tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant')))],
  ])('a person’s answer that %s stays, alone', async (_name, happen) => {
    happen()
    expect(await audit.fillAnswer(input)).toBe(false)
    expect(rows()).toEqual([answer(P, PI1, U.aud, 'compliant')])
  })

  it('an answer that an auditor took over at that very moment is theirs', async () => {
    afterNext('Audit_Result', 'insert', () => { tables.Audit_Result[0].userId = U.aud })
    expect(await audit.fillAnswer(input)).toBe(false)
    expect(rows()).toEqual([expect.objectContaining({ userId: U.aud, findings: 'It is off.' })])
  })

  it('removes nothing that an auditor took over while another one answered', async () => {
    afterNext('Audit_Result', 'insert', () => {
      tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'))
      afterNext('Audit_Result', 'select', () => { tables.Audit_Result[0].userId = U.aud2 })
    })
    expect(await audit.fillAnswer(input)).toBe(false)
    expect(rows().map((r) => r.userId)).toEqual([U.aud2, U.aud])
  })

  it('a head auditor’s own answer stays', async () => {
    failNext('Audit_Result', 'insert', { code: '23505', message: 'duplicate key value violates unique constraint' })
    expect(await audit.fillAnswer(input)).toBe(false)
  })

  it('replaces the AI’s own earlier answer', async () => {
    rows().push(heldAnswer())
    expect(await audit.fillAnswer({ ...input, replacing: { findings: AI_REASON } })).toBe(true)
    expect(rows()).toEqual([expect.objectContaining({ resultId: `ai-${PI1}`, userId: U.head, result: 'non_compliant', findings: 'It is off.', evidenceImages: [NEW] })])
  })

  it.each([
    ['somebody edited the text', { findings: 'Edited' }],
    ['somebody wrote a note', { notes: 'A note' }],
    ['an auditor took it over', { userId: U.aud }],
  ])('neither replaces nor takes back an answer when %s meanwhile', async (_name, over) => {
    rows().push(heldAnswer(PI1, over))
    const before = structuredClone(rows())
    expect(await audit.fillAnswer({ ...input, replacing: { findings: AI_REASON } })).toBe(false)
    expect(await audit.withdrawFill({ projectId: P, itemId: PI1, holderId: U.head, findings: AI_REASON })).toBe(false)
    expect(rows()).toEqual(before)
  })

  it('takes back its own answer, also one without a reason, and nobody else’s', async () => {
    rows().push(heldAnswer(PI1, { findings: null }), heldAnswer('other-item', { findings: null }), answer(P, PI1, U.aud, 'compliant'))
    expect(await audit.withdrawFill({ projectId: P, itemId: PI1, holderId: U.head, findings: null })).toBe(true)
    expect(rows().map((r) => [r.itemId, r.userId])).toEqual([['other-item', U.head], [PI1, U.aud]])
  })

  it.each(['insert', 'select', 'delete'] as const)('says so when the %s fails', async (op) => {
    if (op === 'delete') rows().push(answer(P, PI1, U.aud, 'compliant'))
    failNext('Audit_Result', op)
    await expect(audit.fillAnswer(input)).rejects.toThrow('Could not fill in the answer for the item: database unavailable')
  })

  it('says so when replacing or taking back fails', async () => {
    failNext('Audit_Result', 'update')
    await expect(audit.fillAnswer({ ...input, replacing: { findings: null } })).rejects.toThrow('database unavailable')
    failNext('Audit_Result', 'delete')
    await expect(audit.withdrawFill({ projectId: P, itemId: PI1, holderId: U.head, findings: null })).rejects.toThrow('database unavailable')
  })
})

describe('getProjectAccess with an id that is not a uuid', () => {
  const failing = (code: string) =>
    ({
      from: () => {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: null, error: { message: 'invalid input syntax for type uuid', code } }),
        }
        return query
      },
    }) as never

  it.each(['head_auditor', 'auditor'])('is no access for a %s when Postgres cannot cast the id', async (role) => {
    const audit = createAuditData({ client: () => failing('22P02'), db: async () => db })
    expect(await audit.getProjectAccess('abc', 'u1', role)).toBeNull()
  })

  it.each(['head_auditor', 'auditor'])('still throws for a %s on any other error', async (role) => {
    const audit = createAuditData({ client: () => failing('08006'), db: async () => db })
    await expect(audit.getProjectAccess('abc', 'u1', role)).rejects.toThrow(/project access/)
  })
})
