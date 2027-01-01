import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuditData, type AuditDb } from '../../../../src/features/evidence/auditData.js'

interface Img {
  url: string
  name: string
}
interface Row {
  resultId: string
  projectId: string
  itemId: string
  userId: string
  result: string
  notes: string | null
  findings: string | null
  evidenceImages: Img[] | null
}

const row = (userId: string, over: Partial<Row> = {}): Row => ({
  resultId: `r-${userId}`, projectId: 'p1', itemId: 'i1', userId, result: 'non_compliant',
  notes: `notes of ${userId}`, findings: null, evidenceImages: [], ...over,
})

/** Just enough of the client: select().eq()… and update().eq()…, both awaitable. */
function world(initial: Row[], hooks: { duringUpsert?: (rows: Row[]) => void; failRead?: boolean; failUpdateNumbers?: number[] } = {}) {
  const rows = initial
  const log: string[] = []
  const updates: Partial<Row>[] = []
  let updateCount = 0
  const client = {
    from(table: string) {
      if (table !== 'Audit_Result') throw new Error(`unexpected table ${table}`)
      const filters: [string, unknown][] = []
      const matching = () => rows.filter((r) => filters.every(([c, v]) => (r as never)[c] === v))
      const chain = {
        eq(c: string, v: unknown) { filters.push([c, v]); return chain },
        then(resolve: (v: unknown) => void) {
          log.push('select')
          resolve({ data: structuredClone(matching()), error: null })
        },
      }
      return {
        select: (columns: string) => {
          log.push(`columns:${columns}`)
          if (hooks.failRead) {
            const refused = { eq: () => refused, then: (resolve: (v: unknown) => void) => resolve({ data: null, error: { message: 'read refused' } }) }
            return refused
          }
          return chain
        },
        update(patch: Partial<Row>) {
          const upd = {
            eq(c: string, v: unknown) { filters.push([c, v]); return upd },
            then(resolve: (v: unknown) => void) {
              log.push('update')
              updateCount += 1
              const refused = hooks.failUpdateNumbers?.includes(updateCount) ? { message: 'update refused' } : null
              updates.push(patch)
              if (!refused) for (const r of matching()) Object.assign(r, structuredClone(patch))
              resolve({ error: refused })
            },
          }
          return upd
        },
      }
    },
  }
  const upsert = vi.fn(async (projectId: string, itemId: string, userId: string, guidelineId: string, result: string, notes: string) => {
    log.push('upsert')
    const existing = rows.find((r) => r.userId === userId && r.itemId === itemId && r.projectId === projectId)
    if (existing) Object.assign(existing, { result, notes: notes || null })
    else rows.push({ ...row(userId), projectId, itemId, result, notes: notes || null, resultId: `r-${userId}` })
    hooks.duringUpsert?.(rows)
    return { answered: 0, compliant: 0, nonCompliant: 0, notApplicable: 0, percentage: 0, total: 0 }
  })
  const audit = createAuditData({
    db: async () => ({ upsertAuditResult: upsert }) as unknown as AuditDb,
    client: () => client as never,
  })
  return { rows, log, updates, upsert, audit }
}

const base = { projectId: 'p1', itemId: 'i1', guidelineId: 'g1', userId: 'u1', result: 'compliant' as const }
const ai = (n: number, url = `https://signed/${n}?t=1`): Img => ({ url, name: `AI evidence hl-${n}.jpg` })

describe('applyAnswer', () => {
  let w: ReturnType<typeof world>
  beforeEach(() => { w = world([row('u1'), row('u2')]) })
  const of = (world_: ReturnType<typeof world>, userId: string) => world_.rows.find((r) => r.userId === userId)!

  it('saves the answer with the deciding auditor\'s own notes', async () => {
    await w.audit.applyAnswer(base)
    expect(w.upsert).toHaveBeenCalledWith('p1', 'i1', 'u1', 'g1', 'compliant', 'notes of u1')
    expect(of(w, 'u1')).toMatchObject({ result: 'compliant', notes: 'notes of u1' })
  })

  it('reads only the columns it needs', async () => {
    await w.audit.applyAnswer(base)
    expect(w.log.find((l) => l.startsWith('columns:'))).not.toContain('*')
  })

  describe('another auditor\'s answer to the item', () => {
    const theirs = () => row('u2', { findings: 'From u2', evidenceImages: [{ url: 'data:b', name: 'theirs.png' }] })

    it.each([
      ['accepting', { findingsIfEmpty: 'AI reason', addImages: [ai(1)] }],
      ['accepting with typed findings', { findingsIfEmpty: 'AI reason', typedFindings: 'typed' }],
      ['overriding', { result: 'partially' as const }],
      ['overriding with typed findings', { result: 'partially' as const, typedFindings: 'typed' }],
    ])('stays exactly as it was when %s', async (_how, input) => {
      for (const mine of [[row('u1')], []]) {
        const w2 = world([...mine, theirs()])
        await w2.audit.applyAnswer({ ...base, ...input })
        expect(of(w2, 'u2')).toEqual(theirs())
      }
    })

    it('never ends up in the deciding auditor\'s findings', async () => {
      const w2 = world([theirs()])
      const accepted = await w2.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI reason' })
      expect(accepted.findings).toBe('AI reason')
      const w3 = world([row('u1'), theirs()])
      const overridden = await w3.audit.applyAnswer({ ...base, result: 'partially' })
      expect(overridden.findings).toBeNull()
      expect(of(w3, 'u1').findings).toBeNull()
    })

    it('with the AI\'s picture already on it does not keep the picture from the deciding auditor', async () => {
      w.rows[1].evidenceImages = [ai(1)]
      const out = await w.audit.applyAnswer({ ...base, addImages: [ai(1)] })
      expect(out.evidenceImages).toEqual([ai(1)])
    })
  })

  describe('accepting', () => {
    it('gives empty findings the AI\'s reason', async () => {
      w.rows[0].findings = '   '
      const out = await w.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI reason' })
      expect(out).toEqual({ itemId: 'i1', status: 'compliant', findings: 'AI reason', evidenceImages: [] })
      expect(of(w, 'u1').findings).toBe('AI reason')
    })

    it('keeps the findings the auditor already wrote', async () => {
      w.rows[0].findings = 'My own findings'
      expect((await w.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI reason' })).findings).toBe('My own findings')
      expect(of(w, 'u1').findings).toBe('My own findings')
    })

    it('puts typed findings in place of the stored ones, and ignores blank ones', async () => {
      w.rows[0].findings = 'old own'
      expect((await w.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI', typedFindings: '   ' })).findings).toBe('old own')
      expect((await w.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI', typedFindings: 'typed' })).findings).toBe('typed')
      expect(of(w, 'u1').findings).toBe('typed')
    })

    it('adds the AI\'s pictures after the auditor\'s own', async () => {
      const own: Img = { url: 'data:image/png;base64,AAA', name: 'mine.png' }
      w.rows[0].evidenceImages = [own]
      const out = await w.audit.applyAnswer({ ...base, addImages: [ai(1), ai(2)] })
      expect(of(w, 'u1').evidenceImages).toEqual([own, ai(1), ai(2)])
      expect(out.evidenceImages).toEqual([own, ai(1), ai(2)])
    })

    it('copes with photos that are null', async () => {
      w.rows[0].evidenceImages = null
      await w.audit.applyAnswer({ ...base, addImages: [ai(1)] })
      expect(of(w, 'u1').evidenceImages).toEqual([ai(1)])
    })

    it('twice does not add a picture again, though its link differs', async () => {
      await w.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI', addImages: [ai(1), ai(2)] })
      await w.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI', addImages: [ai(1, 'https://signed/1?t=2'), ai(2, 'https://signed/2?t=2')] })
      expect(of(w, 'u1')).toMatchObject({ evidenceImages: [ai(1), ai(2)], findings: 'AI' })
    })

    it('uses what is on the auditor\'s row after the upsert, which may have taken over an earlier answer of the AI', async () => {
      const w2 = world([], { duringUpsert: (rows) => Object.assign(rows[0], { findings: 'taken over', evidenceImages: [ai(7)] }) })
      const out = await w2.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI', addImages: [ai(1)] })
      expect(out).toMatchObject({ findings: 'taken over', evidenceImages: [ai(7), ai(1)] })
    })
  })

  describe('overriding', () => {
    const withoutAi = { findings: ['AI reason'], imageNamePrefix: 'AI evidence ' }
    const mine: Img = { url: 'data:x', name: 'mine.png' }

    it('takes out the AI\'s reason and pictures that an earlier accept put there, and keeps the auditor\'s photo', async () => {
      Object.assign(w.rows[0], { findings: 'AI reason', evidenceImages: [mine, ai(1)] })
      const out = await w.audit.applyAnswer({ ...base, result: 'non_compliant', withoutAi })
      expect(of(w, 'u1')).toMatchObject({ result: 'non_compliant', findings: null, evidenceImages: [mine] })
      // An empty text, not null: the page then empties its box.
      expect(out).toMatchObject({ findings: '', evidenceImages: [mine] })
    })

    it('keeps findings the auditor wrote or changed', async () => {
      Object.assign(w.rows[0], { findings: 'AI reason, but not on my phone', evidenceImages: [ai(1)] })
      const out = await w.audit.applyAnswer({ ...base, result: 'non_compliant', withoutAi })
      expect(out).toMatchObject({ findings: 'AI reason, but not on my phone', evidenceImages: [] })
    })

    it('puts typed findings in place of the AI\'s reason', async () => {
      Object.assign(w.rows[0], { findings: 'AI reason' })
      const out = await w.audit.applyAnswer({ ...base, result: 'non_compliant', typedFindings: 'typed', withoutAi })
      expect(out.findings).toBe('typed')
      expect(of(w, 'u1').findings).toBe('typed')
    })

    it('keeps the auditor\'s own findings and photos', async () => {
      const mine: Img = { url: 'data:x', name: 'mine.png' }
      Object.assign(w.rows[0], { findings: 'F1', evidenceImages: [mine] })
      const out = await w.audit.applyAnswer({ ...base, result: 'non_compliant', typedFindings: ' ' })
      expect(of(w, 'u1')).toMatchObject({ result: 'non_compliant', findings: 'F1', evidenceImages: [mine] })
      expect(out).toMatchObject({ status: 'non_compliant', findings: 'F1', evidenceImages: [mine] })
    })

    it('saves typed findings, also on a first answer', async () => {
      const w2 = world([row('u2')])
      const out = await w2.audit.applyAnswer({ ...base, result: 'non_compliant', typedFindings: 'typed' })
      expect(out.findings).toBe('typed')
      expect(of(w2, 'u1')).toMatchObject({ result: 'non_compliant', findings: 'typed' })
    })
  })

  it('notes given go to the upsert instead of the stored notes, also when empty', async () => {
    await w.audit.applyAnswer({ ...base, notes: 'typed note' })
    expect(w.upsert).toHaveBeenLastCalledWith('p1', 'i1', 'u1', 'g1', 'compliant', 'typed note')
    await w.audit.applyAnswer({ ...base, notes: '' })
    expect(w.upsert).toHaveBeenLastCalledWith('p1', 'i1', 'u1', 'g1', 'compliant', '')
  })

  it('leaves other items and other projects untouched', async () => {
    const otherItem = row('u1', { itemId: 'i2', resultId: 'x-item', findings: 'keep', evidenceImages: [{ url: 'u', name: 'n' }] })
    const otherProject = row('u1', { projectId: 'p2', resultId: 'x-proj', findings: 'keep2' })
    const w2 = world([row('u1'), otherItem, otherProject])
    const before = structuredClone([otherItem, otherProject])
    await w2.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI', addImages: [ai(1)] })
    await w2.audit.applyAnswer({ ...base, result: 'partially', typedFindings: 'typed' })
    expect([w2.rows[1], w2.rows[2]]).toEqual(before)
  })

  describe('when something fails', () => {
    it('says so, and trying again completes the answer', async () => {
      const w2 = world([], { failUpdateNumbers: [1] })
      const input = { ...base, findingsIfEmpty: 'AI', addImages: [ai(1)] }
      await expect(w2.audit.applyAnswer(input)).rejects.toThrow(/update refused/)
      await w2.audit.applyAnswer(input)
      expect(of(w2, 'u1')).toMatchObject({ result: 'compliant', findings: 'AI', evidenceImages: [ai(1)] })
    })

    it('does not write when the read fails', async () => {
      const w2 = world([row('u1')], { failRead: true })
      await expect(w2.audit.applyAnswer(base)).rejects.toThrow(/read refused/)
      expect(w2.upsert).not.toHaveBeenCalled()
      expect(w2.updates).toHaveLength(0)
    })

    it('does not update when the upsert fails', async () => {
      w.upsert.mockRejectedValueOnce(new Error('upsert refused'))
      await expect(w.audit.applyAnswer({ ...base, findingsIfEmpty: 'AI' })).rejects.toThrow(/upsert refused/)
      expect(w.updates).toHaveLength(0)
    })

    it('without the service key it rejects and upserts nothing', async () => {
      const upsert = vi.fn()
      const audit = createAuditData({ db: async () => ({ upsertAuditResult: upsert }) as unknown as AuditDb, client: () => null })
      await expect(audit.applyAnswer(base)).rejects.toThrow(/service/i)
      expect(upsert).not.toHaveBeenCalled()
    })
  })
})
