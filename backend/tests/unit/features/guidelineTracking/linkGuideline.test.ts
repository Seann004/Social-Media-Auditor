import { beforeEach, describe, expect, it } from 'vitest'
import { createGuidelineLink, planMerge } from '../../../../src/features/guidelineTracking/linkGuideline.js'
import type { FoundPdf } from '../../../../src/features/guidelineTracking/foundPdfRepository.js'
import type { GuidelineSource, GuidelineVersion } from '../../../../src/features/guidelineTracking/repository.js'
import { TrackingError } from '../../../../src/features/guidelineTracking/trackingError.js'
import { createMemoryLink, type MemoryLink } from '../../../helpers/memoryLink.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'

const FROM = 'edpd'
const INTO = 'dark'

const version = (guidelineId: string, versionNo: number, textHash: string, id = `${guidelineId}-v${versionNo}`): GuidelineVersion => ({
  id, guidelineId, versionNo, label: null, origin: 'website', sourceUrl: null, archivedAt: null, fileName: `${id}.pdf`,
  storagePath: `${guidelineId}/${id}.pdf`, textHash, pageCount: 1, fileSize: 10, changeCounts: null, reviewedAt: null,
  followedUpAt: null, createdBy: null, createdAt: `2026-12-0${versionNo}T00:00:00Z`,
})

const source = (guidelineId: string): GuidelineSource => ({
  guidelineId, url: 'https://regulator.test/guide', mode: 'file', documentUrl: null, documentLabel: null, knownUrls: [],
  frequency: 'weekly', nextCheckAt: null, lastCheckedAt: null, lastStatus: null, lastDetail: null, possible: null, createdBy: null,
})

const found = (id: string, guidelineId: string, url: string, status: FoundPdf['status'] = 'waiting'): FoundPdf => ({
  id, guidelineId, url, label: url, share: null, backShare: null, flag: null, textHash: null, turnedDown: [], problem: null,
  tries: 0, status, foundAt: '2026-12-01T00:00:00Z', readAt: null, decidedAt: null,
})

describe('planMerge', () => {
  it('keeps the target copy of the shared start and moves the rest after its versions', () => {
    const plan = planMerge([version(FROM, 1, 'A'), version(FROM, 2, 'B')], [version(INTO, 1, 'A')], INTO)
    expect(plan.duplicates).toEqual([{ id: 'edpd-v1', keepId: 'dark-v1' }])
    expect(plan.moves).toEqual([{ id: 'edpd-v2', versionNo: 2, storagePath: 'dark/edpd-v2.pdf', oldPath: 'edpd/edpd-v2.pdf' }])
  })

  it('moves everything after the target versions when nothing is shared', () => {
    const plan = planMerge([version(FROM, 2, 'B'), version(FROM, 1, 'A')], [version(INTO, 1, 'C')], INTO)
    expect(plan.duplicates).toEqual([])
    expect(plan.moves.map((m) => [m.id, m.versionNo])).toEqual([['edpd-v1', 2], ['edpd-v2', 3]])
  })

  it('moves an old edition that came back instead of losing it', () => {
    const plan = planMerge([version(FROM, 1, 'A'), version(FROM, 2, 'B'), version(FROM, 3, 'A')], [version(INTO, 1, 'A')], INTO)
    expect(plan.duplicates.map((d) => d.id)).toEqual(['edpd-v1'])
    expect(plan.moves.map((m) => [m.id, m.versionNo])).toEqual([['edpd-v2', 2], ['edpd-v3', 3]])
  })

  it('moves nothing when the target already has the whole history', () => {
    const plan = planMerge([version(FROM, 1, 'A')], [version(INTO, 1, 'A'), version(INTO, 2, 'B')], INTO)
    expect(plan).toEqual({ duplicates: [{ id: 'edpd-v1', keepId: 'dark-v1' }], moves: [] })
  })

  it('has nothing to do for a guideline without PDFs', () => {
    expect(planMerge([], [version(INTO, 1, 'A')], INTO)).toEqual({ duplicates: [], moves: [] })
  })
})

describe('createGuidelineLink', () => {
  let tracking: MemoryTracking
  let memory: MemoryLink
  let link: ReturnType<typeof createGuidelineLink>

  const put = (v: GuidelineVersion) => {
    tracking.versions.set(v.id, v)
    tracking.documents.set(v.storagePath, Buffer.from(v.id))
  }

  beforeEach(() => {
    tracking = createMemoryTracking({ [FROM]: 'EDPD', [INTO]: 'Dark patterns', other: 'Other code', web: 'Tracked code' })
    memory = createMemoryLink(tracking, {
      [FROM]: { name: 'EDPD', library: true, questions: 0 },
      [INTO]: { name: 'Dark patterns', library: true, questions: 158 },
      other: { name: 'Other code', library: true, questions: 40 },
      web: { name: 'Tracked code', library: true, questions: 12 },
      empty: { name: 'Empty code', library: true, questions: 0 },
    })
    put(version(FROM, 1, 'A'))
    put(version(FROM, 2, 'B'))
    put(version(INTO, 1, 'A'))
    tracking.sources.set(FROM, source(FROM))
    tracking.sources.set('web', source('web'))
    tracking.checks.push({ id: 'c1', guidelineId: FROM, trigger: 'manual', status: 'first_version', detail: null, versionId: 'edpd-v1', checkedAt: '2026-12-01T00:00:00Z' })
    tracking.checks.push({ id: 'c2', guidelineId: FROM, trigger: 'schedule', status: 'new_version', detail: null, versionId: 'edpd-v2', checkedAt: '2026-12-02T00:00:00Z' })
    tracking.found.set('f1', found('f1', FROM, 'https://regulator.test/a.pdf'))
    tracking.found.set('f2', found('f2', FROM, 'https://regulator.test/b.pdf', 'dismissed'))
    memory.others.push({ table: 'Guideline_Change_Meaning', guidelineId: FROM }, { table: 'Checklist_Update', guidelineId: FROM, versionId: 'edpd-v1' }, { table: 'Notification', guidelineId: FROM })
    link = createGuidelineLink({ repo: tracking.repo, files: tracking.files, links: memory.links })
  })

  const refusal = async (promise: Promise<unknown>) => {
    const err = await promise.then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(TrackingError)
    return err as TrackingError
  }

  it('moves the PDFs, tracking and history onto the target and removes the empty guideline', async () => {
    await link.link(FROM, INTO)
    const into = await tracking.repo.listVersions(INTO)
    expect(into.map((v) => [v.id, v.versionNo])).toEqual([['edpd-v2', 2], ['dark-v1', 1]])
    expect(tracking.versions.has('edpd-v1')).toBe(false)
    expect(tracking.sources.get(INTO)?.url).toBe('https://regulator.test/guide')
    expect(tracking.sources.has(FROM)).toBe(false)
    expect(tracking.checks.map((c) => [c.guidelineId, c.versionId])).toEqual([[INTO, 'dark-v1'], [INTO, 'edpd-v2']])
    expect([...tracking.found.values()].map((f) => [f.guidelineId, f.status])).toEqual([[INTO, 'waiting'], [INTO, 'dismissed']])
    expect(memory.others.every((o) => o.guidelineId === INTO)).toBe(true)
    expect(memory.others.find((o) => o.table === 'Checklist_Update')?.versionId).toBe('dark-v1')
    expect(memory.guidelines.has(FROM)).toBe(false)
    expect(tracking.documents.get('dark/edpd-v2.pdf')?.toString()).toBe('edpd-v2')
    expect(tracking.documents.has('edpd/edpd-v2.pdf')).toBe(false)
    expect(tracking.documents.has('edpd/edpd-v1.pdf')).toBe(false)
    expect(tracking.documents.has('dark/dark-v1.pdf')).toBe(true)
  })

  const unchanged = () => {
    expect(memory.merged).toEqual([])
    expect(tracking.documents.has('edpd/edpd-v2.pdf')).toBe(true)
    expect(tracking.documents.has('dark/edpd-v2.pdf')).toBe(false)
  }

  it.each([
    ['the guideline has questions', () => { memory.guidelines.get(FROM)!.questions = 3 }, INTO, 409, /has its own questions/],
    ['the guideline has a checklist version or draft', () => { memory.guidelines.get(FROM)!.checklistVersions = 1 }, INTO, 409, /Discard the draft first/],
    ['an AI update is open on the guideline', () => { memory.guidelines.get(FROM)!.openUpdate = true }, INTO, 409, /AI update/],
    ['an AI update is open on the target', () => { memory.guidelines.get(INTO)!.openUpdate = true }, INTO, 409, /AI update/],
    ['the target tracks a website', () => undefined, 'web', 409, /already tracks a web address/],
    ['the target has no questions', () => undefined, 'empty', 409, /has no questions/],
    ['the target is not in the library', () => { memory.guidelines.get(INTO)!.library = false }, INTO, 404, /not in the library/],
    ['the target does not exist', () => undefined, 'missing', 404, /not in the library/],
    ['the target is the same guideline', () => undefined, FROM, 409, /itself/],
    ['the guideline is used by a project', () => { memory.guidelines.get(FROM)!.projectCopies = 2 }, INTO, 409, /used by a project/],
  ] as const)('refuses when %s, and changes nothing', async (_what, arrange, into, status, message) => {
    arrange()
    const err = await refusal(link.link(FROM, into))
    expect(err.status).toBe(status)
    expect(err.message).toMatch(message)
    unchanged()
  })

  it('removes the copies again and keeps the originals when the database step fails', async () => {
    memory.failMerge = new Error('database down')
    await expect(link.link(FROM, INTO)).rejects.toThrow('database down')
    unchanged()
    expect(tracking.versions.get('edpd-v2')?.guidelineId).toBe(FROM)
  })

  it('merges nothing and removes the copies made when a file cannot be copied', async () => {
    put(version(FROM, 3, 'C'))
    tracking.documents.delete('edpd/edpd-v3.pdf')
    await expect(link.link(FROM, INTO)).rejects.toThrow()
    unchanged()
    expect(tracking.documents.has('dark/edpd-v3.pdf')).toBe(false)
  })

  it('still counts as linked when the old files cannot be removed', async () => {
    const remove = tracking.files.remove
    tracking.files.remove = async (paths) => {
      if (paths.some((p) => p.startsWith(`${FROM}/`))) throw new Error('storage down')
      return remove(paths)
    }
    await expect(link.link(FROM, INTO)).resolves.toBeUndefined()
    expect(memory.guidelines.has(FROM)).toBe(false)
  })

  describe('candidates', () => {
    it('lists library guidelines with questions, same PDF first, without itself or tracked ones', async () => {
      const { blocked, candidates } = await link.candidates(FROM)
      expect(blocked).toBeNull()
      expect(candidates).toEqual([
        { guidelineId: INTO, guidelineName: 'Dark patterns', questionCount: 158, samePdfs: [1] },
        { guidelineId: 'other', guidelineName: 'Other code', questionCount: 40, samePdfs: [] },
      ])
    })

    it('gives the reason when linking is refused', async () => {
      memory.guidelines.get(FROM)!.checklistVersions = 1
      expect((await link.candidates(FROM)).blocked).toMatch(/Discard the draft first/)
    })
  })
})
