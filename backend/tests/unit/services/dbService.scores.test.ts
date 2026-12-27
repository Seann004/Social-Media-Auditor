import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failNext, resetTables, tables } from '../../helpers/fakeSupabase.js'
import { answer, coreWorld, G2, LOCKED, OTHER, P, PG, PI1, PI2, U } from '../../fixtures/coreWorld.js'
import { fillIn } from '../../fixtures/filledAnswers.js'

vi.mock('../../../src/config/supabase.js', async () => ({ supabase: (await import('../../helpers/fakeSupabase.js')).supabase }))

const db = await import('../../../src/services/dbService.js')

beforeEach(() => { resetTables(coreWorld()) })

describe('compareReferences', () => {
  it('orders clause numbers numerically, and missing references last', () => {
    const refs = ['Clause 10', null, 'Clause 2', 'Clause 2.1', 'Annex A', 'Clause 1']
    expect([...refs].sort(db.compareReferences)).toEqual(['Annex A', 'Clause 1', 'Clause 2', 'Clause 2.1', 'Clause 10', null])
    expect(db.compareReferences(null, null)).toBe(0)
    expect(db.compareReferences('x', null)).toBeLessThan(0)
    expect(db.compareReferences('Clause 3', 'Clause 3')).toBe(0)
  })
})

describe('reconcileEffectiveStatus', () => {
  it('takes a resolution first, an agreed answer next, and needs_review when auditors disagree', () => {
    expect(db.reconcileEffectiveStatus(['compliant', 'non_compliant'], 'partially')).toBe('partially')
    expect(db.reconcileEffectiveStatus(['compliant', 'compliant'])).toBe('compliant')
    expect(db.reconcileEffectiveStatus(['compliant', 'non_compliant'])).toBe('needs_review')
  })
})

describe('fetchProjectComplianceSummary', () => {
  it('answers {} for no projects', async () => {
    expect(await db.fetchProjectComplianceSummary([])).toEqual({})
  })

  it('weights partial answers by half and leaves not-applicable items out of the percentage', async () => {
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'partially'), answer(P, PI2, U.aud, 'not_applicable'))
    expect(await db.fetchProjectComplianceSummary([P])).toEqual({ [P]: { percentage: 50, answered: 2, total: 2 } })
  })

  it('scores an unresolved disagreement at the mean of the answers, without counting it as answered', async () => {
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'), answer(P, PI1, U.aud2, 'non_compliant'), answer(P, PI2, U.aud, 'compliant'))
    expect((await db.fetchProjectComplianceSummary([P]))[P]).toEqual({ percentage: 75, answered: 1, total: 2 })

    tables.Checklist_Resolution.push({ resolutionId: 'x', projectId: P, itemId: PI1, resolvedStatus: 'non_compliant' })
    expect((await db.fetchProjectComplianceSummary([P]))[P]).toEqual({ percentage: 50, answered: 2, total: 2 })
  })

  it('ignores deactivated items and answers to items outside the checklist', async () => {
    tables.Checklist_Item.find((i) => i.itemId === PI2)!.category = '__deactivated__Privacy'
    tables.Audit_Result.push(answer(P, PI2, U.aud, 'compliant'), answer(P, 'stray-item', U.aud, 'compliant'))
    expect((await db.fetchProjectComplianceSummary([P, OTHER]))).toEqual({
      [P]: { percentage: 0, answered: 0, total: 1 },
      [OTHER]: { percentage: 0, answered: 0, total: 0 },
    })
  })

  it('throws when a query fails', async () => {
    for (const table of ['Checklist', 'Checklist_Item', 'Audit_Result', 'Checklist_Resolution']) {
      failNext(table)
      await expect(db.fetchProjectComplianceSummary([P])).rejects.toMatchObject({ message: 'database unavailable' })
    }
  })
})

describe('fetchComplianceScores', () => {
  it('answers [] for a project without guidelines', async () => {
    expect(await db.fetchComplianceScores(OTHER)).toEqual([])
  })

  it('scores each guideline of the project from its own items', async () => {
    // A second guideline with no checklist yet scores zero out of zero.
    tables.Guideline.push({ guidelineId: 'pg2', guidelineName: null, shortName: null, projectId: P, originalGuidelineId: G2 })
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'), answer(P, PI2, U.aud, 'non_compliant'), answer(P, PI2, U.aud2, 'compliant'))
    tables.Checklist_Resolution.push({ resolutionId: 'x', projectId: P, itemId: PI2, resolvedStatus: 'not_applicable' })

    const scores = await db.fetchComplianceScores(P)
    expect(scores).toHaveLength(2)
    expect(scores[0]).toMatchObject({ guidelineId: PG, guidelineName: 'Online Safety Code', totalItems: 2, answeredItems: 2, compliantItems: 1, notApplicableItems: 1, scorePercentage: 100 })
    expect(scores[0]).toMatchObject({ disputedItems: 0, kappa: 0, kappaSharedItems: 1 })
    expect(scores[1]).toMatchObject({ guidelineId: 'pg2', guidelineName: 'Guideline', shortName: 'Guideline', totalItems: 0, answeredItems: 0, scorePercentage: 0 })
    expect(Number.isNaN(Date.parse(scores[0].timeCalculated))).toBe(false)
  })

  it('lowers the score when a second auditor disagrees', async () => {
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'), answer(P, PI2, U.aud, 'compliant'))
    expect((await db.fetchComplianceScores(P))[0].scorePercentage).toBe(100)

    tables.Audit_Result.push(answer(P, PI1, U.aud2, 'partially'), answer(P, PI2, U.aud2, 'compliant'))
    expect((await db.fetchComplianceScores(P))[0]).toMatchObject({ answeredItems: 1, disputedItems: 1, scorePercentage: 87.5 })
  })

  it('throws when a query fails', async () => {
    for (const table of ['Guideline', 'Checklist', 'Checklist_Item', 'Audit_Result', 'Checklist_Resolution']) {
      failNext(table)
      await expect(db.fetchComplianceScores(P)).rejects.toBeTruthy()
    }
  })
})

describe('computeInterRaterReliability', () => {
  it('answers null without two auditors on the same item', async () => {
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'), answer(P, PI2, U.aud2, 'compliant'), answer(P, PI1, U.aud2, 'not_applicable'))
    expect(await db.computeInterRaterReliability(P)).toEqual({ kappa: null, sharedItems: 0, raterCount: 2, byGuideline: { [PG]: { kappa: null, sharedItems: 0 } } })
  })

  it('answers 1 for perfect agreement and -1 for opposite answers', async () => {
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'), answer(P, PI1, U.aud2, 'compliant'))
    expect(await db.computeInterRaterReliability(P)).toMatchObject({ kappa: 1, sharedItems: 1, raterCount: 2 })

    resetTables(coreWorld())
    tables.Audit_Result.push(
      answer(P, PI1, U.aud, 'compliant'), answer(P, PI1, U.aud2, 'non_compliant'),
      answer(P, PI2, U.aud, 'non_compliant'), answer(P, PI2, U.aud2, 'compliant'),
    )
    expect((await db.computeInterRaterReliability(P)).kappa).toBe(-1)
  })

  it('averages kappa over every pair of auditors and reports it per guideline', async () => {
    tables.Audit_Result.push(
      answer(P, PI1, U.aud, 'compliant'), answer(P, PI1, U.aud2, 'partially'), answer(P, PI1, U.head, 'compliant'),
      answer(P, PI2, U.aud, 'non_compliant'), answer(P, PI2, U.aud2, 'non_compliant'),
      answer(P, 'g2-item', U.aud, 'compliant', 'pg2'), answer(P, 'g2-item', U.aud2, 'compliant', 'pg2'),
    )
    const r = await db.computeInterRaterReliability(P)
    expect(r.raterCount).toBe(3)
    expect(r.sharedItems).toBe(3)
    expect(r.kappa).toBeGreaterThan(0)
    expect(r.kappa).toBeLessThan(1)
    expect(r.byGuideline[PG].sharedItems).toBe(2)
    expect(r.byGuideline.pg2).toEqual({ kappa: 1, sharedItems: 1 })
  })

  it('answers the same with and without answers the AI filled in', async () => {
    const people = () => tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'), answer(P, PI1, U.aud2, 'non_compliant'))
    people()
    const without = await db.computeInterRaterReliability(P)

    resetTables(coreWorld())
    people()
    fillIn(PI1)
    fillIn(PI2)
    expect(await db.computeInterRaterReliability(P)).toEqual(without)
  })

  it('weights a partial-versus-compliant split less than a compliant-versus-non-compliant one', () => {
    const near = db.weightedKappa([[2, 1], [0, 0], [2, 2]])!
    const far = db.weightedKappa([[2, 0], [0, 0], [2, 2]])!
    expect(near).toBeGreaterThan(far)
  })

  it('throws when the query fails', async () => {
    failNext('Audit_Result')
    await expect(db.computeInterRaterReliability(LOCKED)).rejects.toBeTruthy()
  })
})
