import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTracker, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const FILE = 'https://regulator.test/code.pdf'
const PAGE = 'https://regulator.test/codes'
const ADMIN = 'admin-1'
const PDF = buildPdf([textPage(['1.1 Services must verify the age of each user.'])])

let names: Record<string, string>
let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl>
let visits: number
let created: { name: string; url: string; userId: string | null }[]
let removed: string[]
let tracker: Tracker

const fails = (problem: 'refused' | 'other') => () => { throw new WebsiteError(`It went wrong (${problem}).`, problem) }
const web: WebReader = {
  open: async (url) => { visits += 1; return (pages.get(url) ?? fails('other'))() },
  printPage: async () => { throw new Error('not used') },
}
const library = {
  async create(input: { name: string; url: string; userId: string | null }) {
    created.push(input)
    const id = `new-${created.length}`
    names[id] = input.name
    return id
  },
  async remove(guidelineId: string) {
    removed.push(guidelineId)
    delete names[guidelineId]
  },
}
const trackNew = (name: string, over = {}) => tracker.trackNew(name, { url: FILE, mode: 'file', frequency: 'weekly', ...over }, ADMIN)

beforeEach(() => {
  names = { old: 'Risk Mitigation Code' }
  memory = createMemoryTracking(names)
  pages = new Map([[FILE, () => ({ kind: 'pdf', url: FILE, bytes: PDF })]])
  visits = 0
  created = []
  removed = []
  tracker = createTracker({ repo: memory.repo, files: memory.files, web, now: () => new Date('2026-12-21T08:00:00.000Z'), library })
})

describe('creating a guideline from its website', () => {
  it('makes the guideline, tracks its address and saves the PDF as version 1', async () => {
    const done = await trackNew('  Child   Safety Code ')
    expect(created).toEqual([{ name: 'Child Safety Code', url: FILE, userId: ADMIN }])
    expect(done).toMatchObject({ guidelineId: 'new-1', check: { status: 'first_version', detail: expect.stringMatching(/^First version saved/) } })
    const state = await tracker.state('new-1')
    expect(state.source).toMatchObject({ url: FILE, frequency: 'weekly', createdBy: ADMIN })
    expect(state.versions.map((v) => v.versionNo)).toEqual([1])
  })

  it('refuses a name already in the library, also in other capitals and spacing, without visiting the website', async () => {
    await expect(trackNew('  risk   MITIGATION code')).rejects.toMatchObject({ status: 409, message: 'A guideline called "Risk Mitigation Code" is already in the library.' })
    expect([created, visits]).toEqual([[], 0])
  })

  it.each([['', 'Give the guideline a name.'], ['   ', 'Give the guideline a name.'], ['x'.repeat(201), 'The name is too long: at most 200 characters.']])(
    'refuses the name %j', async (name, message) => {
      await expect(trackNew(name)).rejects.toMatchObject({ status: 400, message })
      expect(created).toEqual([])
    })

  it('creates nothing when the address does not work', async () => {
    await expect(trackNew('New Code', { url: 'https://regulator.test/missing.pdf' })).rejects.toThrow('It went wrong (other).')
    expect(created).toEqual([])
    expect(memory.sources.size).toBe(0)
  })

  it('tracks a website that refuses apps with reminders, without visiting it again', async () => {
    pages.set(FILE, fails('refused'))
    expect((await tracker.previewNew('New Code', FILE, `new:${ADMIN}`)).kind).toBe('blocked')
    const done = await trackNew('New Code', { evenIfBlocked: true })
    expect(visits).toBe(1)
    expect(done).toMatchObject({ guidelineId: 'new-1', check: { status: 'failed', detail: 'It went wrong (refused).' } })
    expect((await tracker.state('new-1')).source).toMatchObject({ url: FILE })
  })

  it('removes the new guideline again when saving its tracking fails', async () => {
    vi.spyOn(memory.repo, 'saveSource').mockRejectedValueOnce(new Error('the database went away'))
    await expect(trackNew('New Code')).rejects.toThrow('the database went away')
    expect(removed).toEqual(['new-1'])
    expect(memory.sources.size).toBe(0)
    expect(memory.versions.size).toBe(0)
  })

  it('says so when it cannot create guidelines', async () => {
    tracker = createTracker({ repo: memory.repo, files: memory.files, web })
    await expect(trackNew('New Code')).rejects.toMatchObject({ status: 503, message: 'Guidelines cannot be created here.' })
    expect(visits).toBe(0)
  })
})

describe('opening an address for a new name', () => {
  it('suggests the PDF on the page whose name fits', async () => {
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: [{ url: 'https://regulator.test/report.pdf', label: 'Annual report 2025' }, { url: FILE, label: 'Child Safety Code (2026)' }] }))
    expect(await tracker.previewNew('Child Safety Code', PAGE, `new:${ADMIN}`)).toMatchObject({ kind: 'page', suggestedUrl: FILE })
  })

  it('says when the website refuses', async () => {
    pages.set(FILE, fails('refused'))
    expect(await tracker.previewNew('Child Safety Code', FILE, `new:${ADMIN}`)).toMatchObject({ kind: 'blocked', url: FILE })
  })
})
