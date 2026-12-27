import { beforeEach, describe, expect, it } from 'vitest'
import { createChecklistVersions, withChecklistDraft, type ChecklistVersions } from '../../../../src/features/guidelineTracking/checklistVersions.js'
import type { VersionItem } from '../../../../src/features/guidelineTracking/checklistVersionRepository.js'
import { createMemoryChecklistVersions, type MemoryChecklistVersions } from '../../../helpers/memoryChecklistVersions.js'
import { createMemoryReview } from '../../../helpers/memoryReview.js'

const G = 'g1'
const ADMIN = 'u-admin'

const item = (itemId: string, itemDescription: string, category = 'Age', extra: Partial<VersionItem> = {}): VersionItem => ({
  itemId, itemDescription, category, severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null, ...extra,
})

let memory: MemoryChecklistVersions
let pdfs: { id: string; versionNo: number; label: string | null }[]
let versions: ChecklistVersions
let clock: number
let ids: number

function setup(items: VersionItem[] = [item('a', 'Is age checked?'), item('b', 'Is data minimised?', 'Data')], text: string | null = '1.0 (Excel Import)') {
  memory = createMemoryChecklistVersions()
  memory.live.set(G, items)
  memory.liveCategories.set(G, [...new Set(items.map((i) => i.category))])
  memory.versionText.set(G, text)
  memory.names.set(ADMIN, 'Dana Admin')
  pdfs = []
  clock = Date.parse('2026-12-28T10:00:00Z')
  ids = 0
  versions = createChecklistVersions({
    repo: memory.repo,
    tracking: { listVersions: async () => [...pdfs].sort((a, b) => b.versionNo - a.versionNo) as never },
    now: () => new Date((clock += 1000)),
    newId: () => `id-${++ids}`,
  })
}

const numbers = async () => (await versions.list(G)).versions.map((v) => v.number)
const draftIds = async () => (await versions.draft(G)).items.map((i) => i.itemId)

beforeEach(() => setup())

describe('numbering', () => {
  it('saves v1.1 after v1.0, then v1.2', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('1.1')
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified strongly?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('1.2')
    expect(await numbers()).toEqual(['1.2', '1.1', '1.0'])
  })

  it('saves a hand edit as v1.1 even while Version 2 waits, still made from Version 1', async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    await versions.list(G)
    pdfs.push({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    expect((await versions.list(G)).next).toBe('1.1')
    expect((await versions.save(G, ADMIN)).number).toBe('1.1')
    expect((await versions.list(G)).versions[0].basedOn).toEqual({ versionNo: 1, label: 'Edition 1.0', deleted: false })
  })

  it('makes the first save v1.0 when nothing was saved and there is no PDF', async () => {
    setup([], '1.0 (Website)')
    await versions.addItem(G, { itemDescription: 'Is there a privacy notice?', category: 'Privacy', severity: 'minor', reference: null }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('1.0')
  })

  it('gives a guideline with questions its v1.0 when first listed, made from its first PDF', async () => {
    pdfs = [{ id: 'p2', versionNo: 2, label: 'Edition 2.0' }, { id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    const list = await versions.list(G)
    expect(list.versions.map((v) => v.number)).toEqual(['1.0'])
    expect(list.versions[0].basedOn).toEqual({ versionNo: 1, label: 'Edition 1.0', deleted: false })
    expect(list.versions[0].itemCount).toBe(2)
  })

  it('makes no empty v1.0 for a guideline without questions', async () => {
    setup([], '1.0 (Website)')
    expect((await versions.list(G)).versions).toEqual([])
    expect(memory.saved).toEqual([])
  })
})

describe('the list', () => {
  it('lists newest first with who, when, made from and the changes against the version before', async () => {
    await versions.list(G)
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.addItem(G, { itemDescription: 'Is there a report button?', category: 'Safety', severity: 'critical', reference: '4.2' }, ADMIN)
    await versions.removeItem(G, 'b', ADMIN)
    await versions.save(G, ADMIN)
    const [newest, oldest] = (await versions.list(G)).versions
    expect(newest).toMatchObject({ number: '1.1', createdBy: 'Dana Admin', itemCount: 2, changes: { added: 1, edited: 1, removed: 1 } })
    expect(newest.createdAt).toMatch(/^2026-12-28T/)
    expect(oldest).toMatchObject({ number: '1.0', changes: null })
  })

  it('still names the PDF of a version whose PDF was deleted', async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    await versions.list(G)
    memory.saved[0].basedOnVersionId = null
    expect((await versions.list(G)).versions[0].basedOn).toEqual({ versionNo: 1, label: 'Edition 1.0', deleted: true })
  })

  it('says which version a restored version restores', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.save(G, ADMIN)
    const first = (await versions.list(G)).versions[1]
    await versions.restore(G, first.id, ADMIN)
    expect((await versions.list(G)).versions[0]).toMatchObject({ number: '1.2', restoredFrom: '1.0' })
  })

  it('has no draft summary without a draft, and counts the draft changes with one', async () => {
    expect((await versions.list(G)).draft).toBeNull()
    await versions.removeItem(G, 'b', ADMIN)
    expect((await versions.list(G)).draft).toMatchObject({ changes: { added: 0, edited: 0, removed: 1 } })
  })
})

describe('the draft', () => {
  it('starts as a copy of the newest version and leaves the library alone', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    expect(memory.live.get(G)![0].itemDescription).toBe('Is age checked?')
    expect((await versions.draft(G)).items.map((i) => [i.itemId, i.itemDescription, i.status])).toEqual([
      ['a', 'Is age verified?', 'edited'], ['b', 'Is data minimised?', 'same'],
    ])
  })

  it.each([
    ['wording', { itemDescription: 'New words?' }],
    ['severity', { severity: 'critical' }],
    ['category', { category: 'Safety' }],
    ['reference', { reference: '3.1' }],
  ])('marks a question edited when its %s changes', async (_what, patch) => {
    await versions.editItem(G, 'a', patch, ADMIN)
    expect((await versions.draft(G)).items.find((i) => i.itemId === 'a')!.status).toBe('edited')
  })

  it('marks a question unchanged again once edited back', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Other?' }, ADMIN)
    await versions.editItem(G, 'a', { itemDescription: 'Is age checked?' }, ADMIN)
    const view = await versions.draft(G)
    expect(view.items.find((i) => i.itemId === 'a')!.status).toBe('same')
    expect(view.changes).toEqual({ added: 0, edited: 0, removed: 0 })
  })

  it('adds a question with a new id, marked added, and lists its new category', async () => {
    const view = await versions.addItem(G, { itemDescription: 'Is there a report button?', category: 'Safety', severity: 'critical', reference: null }, ADMIN)
    expect(view.items.at(-1)).toMatchObject({ itemId: 'id-1', status: 'added', category: 'Safety' })
    expect(view.categories).toEqual(['Age', 'Data', 'Safety'])
  })

  it('lists a removed question as removed, and drops its emptied category', async () => {
    const view = await versions.removeItem(G, 'b', ADMIN)
    expect(view.items.map((i) => i.itemId)).toEqual(['a'])
    expect(view.removed.map((i) => i.itemId)).toEqual(['b'])
    expect(view.categories).toEqual(['Age'])
  })

  it('drops a question added only in this draft completely when removed', async () => {
    await versions.addItem(G, { itemDescription: 'Temporary?', category: 'Age', severity: 'minor', reference: null }, ADMIN)
    const view = await versions.removeItem(G, 'id-1', ADMIN)
    expect(view.items.map((i) => i.itemId)).toEqual(['a', 'b'])
    expect(view.removed).toEqual([])
  })

  it('brings a removed question back as it was', async () => {
    await versions.editItem(G, 'b', { severity: 'critical' }, ADMIN)
    await versions.removeItem(G, 'b', ADMIN)
    const view = await versions.bringBack(G, 'b', ADMIN)
    expect(view.items.find((i) => i.itemId === 'b')).toMatchObject({ severity: 'major', status: 'same' })
    expect(view.categories).toEqual(['Age', 'Data'])
  })

  it('answers "not found" for a question that is not there', async () => {
    await expect(versions.editItem(G, 'zzz', { itemDescription: 'x' }, ADMIN)).rejects.toMatchObject({ status: 404 })
    await expect(versions.removeItem(G, 'zzz', ADMIN)).rejects.toMatchObject({ status: 404 })
    await expect(versions.bringBack(G, 'a', ADMIN)).rejects.toMatchObject({ status: 404 })
  })

  it('shows the newest version again after discarding', async () => {
    await versions.removeItem(G, 'b', ADMIN)
    await versions.discard(G)
    expect(memory.drafts.size).toBe(0)
    expect(await draftIds()).toEqual(['a', 'b'])
  })
})

describe('saving', () => {
  it('makes the library exactly the draft, keeps a frozen copy, keeps the version note and deletes the draft', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.addItem(G, { itemDescription: 'Is there a report button?', category: 'Safety', severity: 'critical', reference: null }, ADMIN)
    await versions.removeItem(G, 'b', ADMIN)
    const added = (await versions.draft(G)).items.find((i) => i.itemDescription === 'Is there a report button?')!.itemId
    await versions.save(G, ADMIN)
    expect(memory.live.get(G)!.map((i) => [i.itemId, i.itemDescription])).toEqual([['a', 'Is age verified?'], [added, 'Is there a report button?']])
    expect(memory.liveCategories.get(G)).toEqual(['Age', 'Safety'])
    expect(memory.saved.find((v) => v.minor === 1)!.items.map((i) => i.itemId)).toEqual(['a', added])
    expect(memory.versionText.get(G)).toBe('1.1 (Excel Import)')
    expect(memory.drafts.size).toBe(0)
  })

  it.each([[null, '1.1'], ['', '1.1'], ['1', '1.1'], ['Draft', '1.1']])('turns the version text %j into %j', async (text, expected) => {
    setup(undefined, text)
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.save(G, ADMIN)
    expect(memory.versionText.get(G)).toBe(expected)
  })

  it('refuses a save with no draft, or a draft that changes nothing', async () => {
    await expect(versions.save(G, ADMIN)).rejects.toMatchObject({ status: 409, message: 'There are no changes to save.' })
    await versions.editItem(G, 'a', { itemDescription: 'x?' }, ADMIN)
    await versions.editItem(G, 'a', { itemDescription: 'Is age checked?' }, ADMIN)
    await expect(versions.save(G, ADMIN)).rejects.toMatchObject({ status: 409 })
  })

  it('can simply be saved again after failing halfway', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    const insert = memory.repo.insertSaved
    memory.repo.insertSaved = async () => { throw new Error('connection lost') }
    await expect(versions.save(G, ADMIN)).rejects.toThrow('connection lost')
    memory.repo.insertSaved = insert
    await versions.save(G, ADMIN)
    expect(memory.saved.map((v) => `${v.major}.${v.minor}`)).toEqual(['1.0', '1.1'])
    expect(memory.live.get(G)![0].itemDescription).toBe('Is age verified?')
  })

  it('tells the second of two admins saving at once to reload, and keeps the draft', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    const insert = memory.repo.insertSaved
    memory.repo.insertSaved = async (v) => { await insert({ ...v, id: 'other' }); await insert(v) }
    await expect(versions.save(G, ADMIN)).rejects.toMatchObject({ status: 409, message: 'Someone saved a new version a moment ago. Reload to see it.' })
    expect(memory.saved.filter((v) => v.minor === 1)).toHaveLength(1)
    expect(memory.drafts.has(G)).toBe(true)
  })

  it('never changes a frozen copy afterwards', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.save(G, ADMIN)
    await versions.editItem(G, 'a', { itemDescription: 'Changed again?' }, ADMIN)
    memory.live.get(G)![0].itemDescription = 'Tampered?'
    const v11 = memory.saved.find((v) => v.minor === 1)!
    expect((await versions.items(G, v11.id)).items[0].itemDescription).toBe('Is age verified?')
  })
})

describe('restoring', () => {
  async function toV12() {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.save(G, ADMIN)
    await versions.removeItem(G, 'b', ADMIN)
    await versions.save(G, ADMIN)
    return (await versions.list(G)).versions
  }

  it('saves the old questions as the next version', async () => {
    const [, , v10] = await toV12()
    const restored = await versions.restore(G, v10.id, ADMIN)
    expect(restored.number).toBe('1.3')
    expect(memory.live.get(G)!.map((i) => [i.itemId, i.itemDescription])).toEqual([['a', 'Is age checked?'], ['b', 'Is data minimised?']])
    expect(memory.liveCategories.get(G)).toEqual(['Age', 'Data'])
    expect(memory.saved.find((v) => v.minor === 3)!.restoredFrom).toBe(v10.id)
  })

  it('refuses while there are unsaved changes, and keeps them', async () => {
    const [, , v10] = await toV12()
    await versions.editItem(G, 'a', { itemDescription: 'Unsaved?' }, ADMIN)
    await expect(versions.restore(G, v10.id, ADMIN)).rejects.toMatchObject({ status: 409, message: 'Save or discard your changes first.' })
    expect(memory.drafts.get(G)!.items[0].itemDescription).toBe('Unsaved?')
  })

  it('refuses to restore the current version', async () => {
    const [v12] = await toV12()
    await expect(versions.restore(G, v12.id, ADMIN)).rejects.toMatchObject({ status: 409 })
  })

  it('answers "not found" for an unknown version or one of another guideline', async () => {
    await toV12()
    await expect(versions.restore(G, 'nope', ADMIN)).rejects.toMatchObject({ status: 404 })
    await expect(versions.restore('g2', memory.saved[0].id, ADMIN)).rejects.toMatchObject({ status: 404 })
  })
})

describe('freezing before a new PDF', () => {
  it('saves an unsaved draft as v1.x under the admin who made it', async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: null }]
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    const frozen = await versions.freezeBeforeNewPdf(G)
    expect(frozen?.number).toBe('1.1')
    expect(memory.saved.find((v) => v.minor === 1)!.createdBy).toBe(ADMIN)
    expect(memory.drafts.size).toBe(0)
  })

  it('saves nothing without a draft', async () => {
    await versions.list(G)
    expect(await versions.freezeBeforeNewPdf(G)).toBeNull()
    expect(memory.saved).toHaveLength(1)
  })
})

describe("one version's questions", () => {
  it('gives its number and questions in their saved order', async () => {
    const [v10] = (await versions.list(G)).versions
    const found = await versions.items(G, v10.id)
    expect(found.number).toBe('1.0')
    expect(found.items.map((i) => i.itemId)).toEqual(['a', 'b'])
  })

  it('answers "not found" for an unknown version', async () => {
    await expect(versions.items(G, 'nope')).rejects.toMatchObject({ status: 404 })
  })
})

describe('accepted suggestions go into the draft', () => {
  function wrapped() {
    const review = createMemoryReview([item('x', 'Old live question?')])
    return { review, repo: withChecklistDraft(review.repo, versions) }
  }

  it('adds a new question to the draft, not the library', async () => {
    const { repo } = wrapped()
    await repo.addItem(G, { itemId: 'n1', itemDescription: 'New?', category: 'Age', severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null, verbatimClauseText: 'clause' })
    expect(await draftIds()).toEqual(['a', 'b', 'n1'])
    expect(memory.live.get(G)!.map((i) => i.itemId)).toEqual(['a', 'b'])
  })

  it('edits and removes in the draft', async () => {
    const { repo } = wrapped()
    await repo.patchItem(G, 'a', { itemDescription: 'Is age verified?', verbatimClauseText: 'new clause' })
    await repo.deleteItem(G, 'b')
    const view = await versions.draft(G)
    expect(view.items.map((i) => [i.itemId, i.itemDescription, i.verbatimClauseText])).toEqual([['a', 'Is age verified?', 'new clause']])
    expect(view.removed.map((i) => i.itemId)).toEqual(['b'])
  })

  it('matches against the draft when there is one, and the newest version when there is not', async () => {
    const { repo } = wrapped()
    expect((await repo.listItems(G)).map((i) => i.itemId)).toEqual(['a', 'b'])
    await versions.removeItem(G, 'b', ADMIN)
    expect((await repo.listItems(G)).map((i) => i.itemId)).toEqual(['a'])
  })

  it('keeps the category order in the draft', async () => {
    const { repo } = wrapped()
    expect(await repo.listCategories(G)).toEqual(['Age', 'Data'])
    await repo.saveCategories(G, ['Data', 'Age', 'Safety'])
    expect((await versions.draft(G)).categories).toEqual(['Data', 'Age', 'Safety'])
    expect(memory.liveCategories.get(G)).toEqual(['Age', 'Data'])
  })
})

describe('a new PDF version number', () => {
  function wrapped() {
    return withChecklistDraft(createMemoryReview([item('x', 'Old live question?')]).repo, versions)
  }

  beforeEach(async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    await versions.list(G)
  })

  it('an accepted change from Version 2 makes the next save v2.0, made from Version 2', async () => {
    pdfs.push({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await wrapped().patchItem(G, 'a', { itemDescription: 'Is age verified?' })
    expect((await versions.list(G)).next).toBe('2.0')
    expect((await versions.save(G, ADMIN)).number).toBe('2.0')
    expect((await versions.list(G)).versions[0].basedOn).toEqual({ versionNo: 2, label: 'Edition 2.0', deleted: false })
  })

  it('keeps v2.0 when the admin also edits by hand before saving', async () => {
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    await versions.editItem(G, 'b', { itemDescription: 'Is data kept short?' }, ADMIN)
    await wrapped().deleteItem(G, 'a')
    await versions.editItem(G, 'b', { itemDescription: 'Is data kept shorter?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('2.0')
  })

  it('counts hand edits after v2.0 as v2.1, still made from Version 2', async () => {
    pdfs.push({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await wrapped().patchItem(G, 'a', { itemDescription: 'Is age verified?' })
    await versions.save(G, ADMIN)
    await versions.editItem(G, 'b', { itemDescription: 'Is data kept short?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('2.1')
    expect((await versions.list(G)).versions[0].basedOn).toEqual({ versionNo: 2, label: 'Edition 2.0', deleted: false })
  })

  it('an accepted change with no newer PDF stays a minor', async () => {
    await wrapped().patchItem(G, 'a', { itemDescription: 'Is age verified?' })
    expect((await versions.save(G, ADMIN)).number).toBe('1.1')
  })

  it('restoring an old version while Version 2 waits gives a minor', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.save(G, ADMIN)
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    const v10 = (await versions.list(G)).versions.find((v) => v.number === '1.0')!
    expect((await versions.restore(G, v10.id, ADMIN)).number).toBe('1.2')
  })

  it('freezing a draft holding Version 2 changes saves it as v2.0 before Version 3 is read', async () => {
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    await wrapped().patchItem(G, 'a', { itemDescription: 'Is age verified?' })
    pdfs.push({ id: 'p3', versionNo: 3, label: null })
    expect((await versions.freezeBeforeNewPdf(G))?.number).toBe('2.0')
  })
})

describe('editing from an older version', () => {
  async function toV11() {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.save(G, ADMIN)
    return (await versions.list(G)).versions
  }

  it('puts its questions and categories in the draft and saves nothing', async () => {
    const [, v10] = await toV11()
    const view = await versions.draftFrom(G, v10.id, ADMIN)
    expect(view.items.map((i) => [i.itemId, i.itemDescription, i.status])).toEqual([['a', 'Is age checked?', 'edited'], ['b', 'Is data minimised?', 'same']])
    expect(view.categories).toEqual(['Age', 'Data'])
    expect(view.next).toBe('1.2')
    expect(memory.saved).toHaveLength(2)
    expect(memory.live.get(G)!.find((i) => i.itemId === 'a')!.itemDescription).toBe('Is age verified?')
  })

  it('saves as the next minor, restoring that version', async () => {
    const [, v10] = await toV11()
    await versions.draftFrom(G, v10.id, ADMIN)
    await versions.editItem(G, 'b', { itemDescription: 'Is data kept short?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('1.2')
    expect((await versions.list(G)).versions[0].restoredFrom).toBe('1.0')
  })

  it('refuses while there are unsaved changes, and keeps them', async () => {
    const [, v10] = await toV11()
    await versions.editItem(G, 'b', { itemDescription: 'Unsaved?' }, ADMIN)
    await expect(versions.draftFrom(G, v10.id, ADMIN)).rejects.toMatchObject({ status: 409, message: 'Save or discard your changes first.' })
    expect(memory.drafts.get(G)!.items[1].itemDescription).toBe('Unsaved?')
  })

  it('refuses the current version, and answers "not found" for an unknown one or one of another guideline', async () => {
    const [v11] = await toV11()
    await expect(versions.draftFrom(G, v11.id, ADMIN)).rejects.toMatchObject({ status: 409 })
    await expect(versions.draftFrom(G, 'nope', ADMIN)).rejects.toMatchObject({ status: 404 })
    await expect(versions.draftFrom('g2', v11.id, ADMIN)).rejects.toMatchObject({ status: 404 })
  })
})

describe('made from the PDF its questions come from', () => {
  function wrapped() {
    return withChecklistDraft(createMemoryReview([item('x', 'Old live question?')]).repo, versions)
  }

  async function toV20() {
    pdfs = [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    await versions.list(G)
    pdfs.push({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await wrapped().patchItem(G, 'a', { itemDescription: 'Is age verified?' })
    await versions.save(G, ADMIN)
    return (await versions.list(G)).versions
  }

  it('a restored v1.0 saves as v2.1 but stays made from Version 1', async () => {
    const [, v10] = await toV20()
    expect((await versions.restore(G, v10.id, ADMIN)).number).toBe('2.1')
    expect((await versions.list(G)).versions[0].basedOn).toEqual({ versionNo: 1, label: 'Edition 1.0', deleted: false })
  })

  it('editing from v1.0 also stays made from Version 1', async () => {
    const [, v10] = await toV20()
    await versions.draftFrom(G, v10.id, ADMIN)
    await versions.editItem(G, 'b', { itemDescription: 'Is data kept short?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('2.1')
    expect((await versions.list(G)).versions[0].basedOn?.versionNo).toBe(1)
  })

  it('accepting a Version 2 change into a draft started from v1.0 makes it made from Version 2 again', async () => {
    const [, v10] = await toV20()
    await versions.draftFrom(G, v10.id, ADMIN)
    await wrapped().patchItem(G, 'b', { itemDescription: 'Is data kept short?' })
    expect((await versions.save(G, ADMIN)).number).toBe('2.1')
    expect((await versions.list(G)).versions[0].basedOn?.versionNo).toBe(2)
  })

  it('the draft summary says which PDF the draft is made from', async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: null }]
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    expect((await versions.list(G)).draft?.madeFrom).toBe(1)
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    await wrapped().patchItem(G, 'b', { itemDescription: 'Is data kept short?' })
    expect((await versions.list(G)).draft?.madeFrom).toBe(2)
  })
})
