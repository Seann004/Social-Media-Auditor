import { beforeEach, describe, expect, it } from 'vitest'
import { createChecklistVersions, type ChecklistVersions } from '../../../../src/features/guidelineTracking/checklistVersions.js'
import type { VersionItem } from '../../../../src/features/guidelineTracking/checklistVersionRepository.js'
import { createMemoryChecklistVersions, type MemoryChecklistVersions } from '../../../helpers/memoryChecklistVersions.js'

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
let locked: boolean

function setup(items: VersionItem[] = [item('a', 'Is age checked?'), item('b', 'Is data minimised?', 'Data')], text: string | null = '1.0 (Excel Import)') {
  memory = createMemoryChecklistVersions()
  memory.live.set(G, items)
  memory.liveCategories.set(G, [...new Set(items.map((i) => i.category))])
  memory.versionText.set(G, text)
  memory.names.set(ADMIN, 'Dana Admin')
  pdfs = []
  clock = Date.parse('2026-12-28T10:00:00Z')
  ids = 0
  locked = false
  versions = createChecklistVersions({
    repo: memory.repo,
    tracking: { listVersions: async () => [...pdfs].sort((a, b) => b.versionNo - a.versionNo) as never },
    now: () => new Date((clock += 1000)),
    newId: () => `id-${++ids}`,
    guard: { assertEditable: async () => { if (locked) throw new Error('locked') } },
  })
}

const numbers = async () => (await versions.list(G)).versions.map((v) => v.number)
const draftIds = async () => (await versions.draft(G)).items.map((i) => i.itemId)

/** A finished AI update from the newest PDF: it changes one question. */
async function fromNewPdf(itemId: string, itemDescription: string) {
  const { id, versionNo, label } = pdfs.at(-1)!
  const [items, categories] = [await versions.currentItems(G), await versions.currentCategories(G)]
  await versions.fillDraft(G, { items: items.map((i) => (i.itemId === itemId ? { ...i, itemDescription } : i)), categories }, { id, versionNo, label }, ADMIN)
}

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

describe('a new PDF version number', () => {
  beforeEach(async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    await versions.list(G)
  })

  it('an accepted change from Version 2 makes the next save v2.0, made from Version 2', async () => {
    pdfs.push({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await fromNewPdf('a', 'Is age verified?')
    expect((await versions.list(G)).next).toBe('2.0')
    expect((await versions.save(G, ADMIN)).number).toBe('2.0')
    expect((await versions.list(G)).versions[0].basedOn).toEqual({ versionNo: 2, label: 'Edition 2.0', deleted: false })
  })

  it('keeps v2.0 when the admin also edits by hand before saving', async () => {
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    await fromNewPdf('a', 'Is age verified?')
    await versions.editItem(G, 'b', { itemDescription: 'Is data kept shorter?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('2.0')
  })

  it('counts hand edits after v2.0 as v2.1, still made from Version 2', async () => {
    pdfs.push({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await fromNewPdf('a', 'Is age verified?')
    await versions.save(G, ADMIN)
    await versions.editItem(G, 'b', { itemDescription: 'Is data kept short?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('2.1')
    expect((await versions.list(G)).versions[0].basedOn).toEqual({ versionNo: 2, label: 'Edition 2.0', deleted: false })
  })

  it('a second update from the same PDF stays a minor', async () => {
    await fromNewPdf('a', 'Is age verified?')
    expect((await versions.save(G, ADMIN)).number).toBe('1.1')
  })

  it('restoring an old version while Version 2 waits gives a minor', async () => {
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await versions.save(G, ADMIN)
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    const v10 = (await versions.list(G)).versions.find((v) => v.number === '1.0')!
    expect((await versions.restore(G, v10.id, ADMIN)).number).toBe('1.2')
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
  async function toV20() {
    pdfs = [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    await versions.list(G)
    pdfs.push({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await fromNewPdf('a', 'Is age verified?')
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

  it('the draft summary says which PDF the draft is made from', async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: null }]
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    expect((await versions.list(G)).draft?.madeFrom).toBe(1)
    await versions.discard(G)
    pdfs.push({ id: 'p2', versionNo: 2, label: null })
    await fromNewPdf('b', 'Is data kept short?')
    expect((await versions.list(G)).draft?.madeFrom).toBe(2)
  })
})

describe('two people at one checklist', () => {
  const edit = (itemId: string, itemDescription: string) => versions.editItem(G, itemId, { itemDescription }, ADMIN)
  const conflict = { status: 409, message: 'Someone else changed this draft a moment ago. Reload to see it.' }

  it.each([['the first edit makes the draft', false], ['there is a draft', true]])('keeps the first edit and tells the second to reload, when %s', async (_, hasDraft) => {
    await versions.list(G)
    if (hasDraft) await edit('a', 'Is age known?')
    const results = await Promise.allSettled([edit('a', 'Is age verified?'), edit('b', 'Is data kept short?')])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject(conflict)
    expect((await versions.draft(G)).items.map((i) => i.itemDescription)).toEqual(['Is age verified?', 'Is data minimised?'])
  })

  it('keeps an edit that arrives during a save as the next draft', async () => {
    await edit('a', 'Is age verified?')
    const applyLive = memory.repo.applyLive
    memory.repo.applyLive = async (...args) => {
      memory.repo.applyLive = applyLive
      await edit('b', 'Is data kept short?')
      await applyLive(...args)
    }
    expect((await versions.save(G, ADMIN)).number).toBe('1.1')
    const view = await versions.draft(G)
    expect(view).toMatchObject({ current: '1.1', next: '1.2', hasChanges: true, changes: { added: 0, edited: 1, removed: 0 } })
    expect(view.items[1].itemDescription).toBe('Is data kept short?')
  })

  it('changes nothing by hand while the checklist is locked', async () => {
    await edit('a', 'Is age verified?')
    const v10 = (await versions.list(G)).versions[0]
    locked = true
    for (const work of [
      () => edit('b', 'x?'), () => versions.addItem(G, { itemDescription: 'New?', category: 'Age', severity: 'minor', reference: null }, ADMIN),
      () => versions.removeItem(G, 'a', ADMIN), () => versions.bringBack(G, 'a', ADMIN), () => versions.save(G, ADMIN), () => versions.discard(G),
      () => versions.restore(G, v10.id, ADMIN), () => versions.draftFrom(G, v10.id, ADMIN),
    ]) await expect(work()).rejects.toThrow('locked')
    expect((await versions.draft(G)).items[0].itemDescription).toBe('Is age verified?')
  })
})

describe('the PDF a checklist belongs to', () => {
  const both = () => [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }, { id: 'p2', versionNo: 2, label: 'Edition 2.0' }]

  it('stays the same PDF when an older edition is added before it', async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: 'Edition 1.0' }]
    await versions.list(G)
    pdfs = [{ id: 'p0', versionNo: 1, label: 'Draft edition' }, { id: 'p1', versionNo: 2, label: 'Edition 1.0' }]
    expect(await versions.madeFromOf(G)).toEqual({ id: 'p1', versionNo: 2, label: 'Edition 1.0' })
    expect((await versions.list(G)).versions[0]).toMatchObject({ number: '1.0', basedOn: { versionNo: 2, label: 'Edition 1.0', deleted: false } })
    const v10 = (await versions.list(G)).versions[0]
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('1.1')
    expect((await versions.restore(G, v10.id, ADMIN)).number).toBe('1.2')
  })

  it('is the PDF really used when one was skipped: v3.0 comes after v1.0', async () => {
    pdfs = [...both(), { id: 'p3', versionNo: 3, label: null }]
    await versions.list(G)
    expect(await versions.madeFromOf(G)).toMatchObject({ id: 'p1' })
    await fromNewPdf('a', 'Is age verified?')
    expect((await versions.save(G, ADMIN)).number).toBe('3.0')
    expect(await versions.madeFromOf(G)).toMatchObject({ id: 'p3', versionNo: 3 })
  })

  it('is the older one again after restoring v1.0', async () => {
    pdfs = both()
    await versions.list(G)
    await fromNewPdf('a', 'Is age verified?')
    await versions.save(G, ADMIN)
    await versions.restore(G, (await versions.list(G)).versions[1].id, ADMIN)
    expect(await versions.madeFromOf(G)).toMatchObject({ id: 'p1' })
  })

  it('is still named after it was deleted, and another can be chosen', async () => {
    pdfs = both()
    await versions.list(G)
    memory.saved[0].basedOnVersionId = null
    pdfs = [{ id: 'p2', versionNo: 2, label: 'Edition 2.0' }]
    expect(await versions.madeFromOf(G)).toEqual({ id: null, versionNo: 1, label: 'Edition 1.0' })
    await versions.setMadeFrom(G, 'p2')
    expect(await versions.madeFromOf(G)).toEqual({ id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    await expect(versions.setMadeFrom(G, 'other')).rejects.toMatchObject({ status: 404 })
  })

  it('is not known for a first checklist typed by hand: it starts at v1.0', async () => {
    setup([])
    pdfs = both()
    await versions.addItem(G, { itemDescription: 'Is there a notice?', category: 'Privacy', severity: 'minor', reference: null }, ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('1.0')
    expect(await versions.madeFromOf(G)).toBeNull()
  })

  it('numbers a first checklist made by AI from Version 2 as v2.0', async () => {
    setup([])
    pdfs = both()
    await versions.fillDraft(G, { items: [item('n', 'Is there a notice?')], categories: ['Age'] }, pdfs[1], ADMIN)
    expect((await versions.save(G, ADMIN)).number).toBe('2.0')
  })

  it('does not save a draft by itself when another PDF arrives', async () => {
    pdfs = [both()[0]]
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    pdfs = both()
    expect(await versions.list(G)).toMatchObject({ next: '1.1', versions: [{ number: '1.0' }], draft: { madeFrom: 1 } })
  })
})

describe('filling the draft with an update', () => {
  it('never replaces unsaved changes', async () => {
    pdfs = [{ id: 'p1', versionNo: 1, label: null }]
    await versions.editItem(G, 'a', { itemDescription: 'Is age verified?' }, ADMIN)
    await expect(fromNewPdf('b', 'x?')).rejects.toMatchObject({ status: 409, message: 'Save or discard your changes first.' })
    expect((await versions.draft(G)).items[0].itemDescription).toBe('Is age verified?')
  })
})
