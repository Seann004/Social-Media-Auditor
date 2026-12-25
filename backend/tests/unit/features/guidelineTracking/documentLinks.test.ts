import { describe, expect, it } from 'vitest'
import { findDocuments, rankDocuments, suggestDocument, type PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'

const firstChoice = (...args: Parameters<typeof rankDocuments>) => { const { current, candidates } = rankDocuments(...args); return candidates[0] ?? current }

const PAGE = 'https://regulator.test/codes/child-safety'
const V1 = 'https://regulator.test/files/2022-03/guidelines_on_dark_patterns_in_social_media_en.pdf'
const V2 = 'https://regulator.test/files/2023-02/guidelines_on_deceptive_design_patterns_in_social_media_v2_en_0.pdf'
const link = (url: string, text: string): PageLink => ({ url, text })

describe('findDocuments', () => {
  it('keeps the PDF links of a page, each once, with a readable name', () => {
    const found = findDocuments([
      link('/about', 'About us'),
      link(V1, 'Download the code'),
      link(`${V1}#page=3`, 'See page 3'),
      link('/media/annex%20b.pdf?x=1', ''),
      link('mailto:a@b.test', 'report.pdf'),
      link('/getfile/123', 'Privacy code (PDF, 2 MB)'),
    ], PAGE)
    expect(found).toEqual([
      { url: V1, label: 'Download the code' },
      { url: 'https://regulator.test/media/annex%20b.pdf?x=1', label: 'annex b.pdf' },
      { url: 'https://regulator.test/getfile/123', label: 'Privacy code (PDF, 2 MB)' },
    ])
  })
})

describe('rankDocuments, first choice', () => {
  const tracked = { url: V1, label: 'Guidelines on dark patterns in social media' }

  it('stays with the tracked document while the page lists nothing new', () => {
    const docs = [{ url: V1, label: tracked.label }, { url: 'https://regulator.test/other.pdf', label: 'Annual report' }]
    expect(firstChoice(docs, tracked, docs.map((d) => d.url))?.url).toBe(V1)
  })

  it('moves to a new edition, also when the old one is still listed', () => {
    const docs = [{ url: V1, label: tracked.label }, { url: V2, label: 'Guidelines on deceptive design patterns in social media, version 2' }]
    expect(firstChoice(docs, tracked, [V1])?.url).toBe(V2)
  })

  it('does not move to a new document about something else', () => {
    const docs = [{ url: V1, label: tracked.label }, { url: 'https://regulator.test/press.pdf', label: 'Press release on fines' }]
    expect(firstChoice(docs, tracked, [V1])?.url).toBe(V1)
  })

  it('does not move back to another document that was there from the start', () => {
    const docs = [{ url: V2, label: 'Guidelines on patterns in social media' }, { url: V1, label: tracked.label }]
    expect(firstChoice(docs, tracked, [V1, V2])?.url).toBe(V1)
  })

  it('finds the document again when its address and date changed', () => {
    const docs = [{ url: 'https://regulator.test/files/2025/guidelines_on_dark_patterns_in_social_media_en.pdf', label: 'Read the guidelines' }]
    expect(firstChoice(docs, tracked, [V1])?.url).toBe(docs[0].url)
  })

  it.each([
    ['Guidelines 05/2020 on consent under Regulation 2016/679', 'Guidelines 04/2026 on profiling under Regulation 2016/679'],
    ['Guidelines 05/2020 on children and consent', 'Guidelines 04/2026 on children and consent'],
    ['Code of practice on illegal harms', 'Code of practice on pornography services'],
  ])('stays with "%s" when the page adds "%s"', (label, other) => {
    const own = { url: 'https://regulator.test/a.pdf', label }
    const docs = [own, { url: 'https://regulator.test/b.pdf', label: other }]
    expect(firstChoice(docs, own, [own.url])?.url).toBe(own.url)
  })

  it('knows a new edition by the number of the document', () => {
    const own = { url: 'https://regulator.test/a.pdf', label: 'Guidelines 05/2020 on consent under Regulation 2016/679' }
    const next = { url: 'https://regulator.test/b.pdf', label: 'Guidelines 05/2020 on consent under Regulation 2016/679, version 2.0, 4/05/2026' }
    expect(firstChoice([own, next], own, [own.url])?.url).toBe(next.url)
  })

  it('finds a new edition of a document with a name that says little', () => {
    const own = { url: 'https://regulator.test/1.pdf', label: 'Code of practice' }
    const next = { url: 'https://regulator.test/2.pdf', label: 'Code of practice 2027' }
    expect(firstChoice([own, next], own, [own.url])?.url).toBe(next.url)
  })

  it('gives nothing when the page no longer lists a document like it', () => {
    expect(firstChoice([{ url: 'https://regulator.test/press.pdf', label: 'Press release' }], tracked, [V1])).toBeNull()
  })
})

describe('suggestDocument, between editions of one document', () => {
  const link = (url: string, label = url.split('/').at(-1)!) => ({ url, label })
  const suggested = (documents: { url: string; label: string }[], ...names: string[]) => suggestDocument(documents, names)?.url

  it('finds the final EDPB guidelines by their official title, not the draft or a translation', () => {
    const final = link('https://www.edpb.europa.eu/system/files/documents/2023-02/edpb_03-2022_guidelines_on_deceptive_design_patterns_in_social_media_platform_interfaces_v2_en_0.pdf', 'Guidelines 03/2022 - Version 2.0')
    const draft = link('https://www.edpb.europa.eu/system/files/2022-03/edpb_03-2022_guidelines_on_dark_patterns_in_social_media_platform_interfaces_en.pdf')
    const translation = link('https://datepersonale.md/wp-content/uploads/2024/01/edpb_03-2022_guidelines_on_deceptive_design_patterns_in_social_media_platform_interfaces_v2_en_0_en-ro_final.pdf', 'Orient\u0103rile 03/2022')
    const title = 'Guidelines 03/2022 on deceptive design patterns in social media platform interfaces'
    expect(suggested([final, draft, translation], 'EDPB_audit_checklist_v3', title)).toBe(final.url)
    expect(suggested([translation, draft, final], 'EDPB_audit_checklist_v3', title)).toBe(final.url)
  })

  it.each([
    ['the higher version', 'https://r.test/kids-code-v2.pdf', 'https://r.test/kids-code-v10.pdf'],
    ['the higher minor version', 'https://r.test/kids_code_v2.9.pdf', 'https://r.test/kids_code_v2.10.pdf'],
    ['the later year in the name', 'https://r.test/2025/01/kids-code-2023.pdf', 'https://r.test/2024/01/kids-code-2024.pdf'],
    ['the later folder', 'https://r.test/2022-03/kids-code.pdf', 'https://r.test/2023-02/kids-code.pdf'],
    ['the final text over a newer draft', 'https://r.test/2025-01/kids-code-draft.pdf', 'https://r.test/2024-01/kids-code.pdf'],
  ])('prefers %s when the names are equally alike', (_what, older, newer) => {
    expect(suggested([link(older), link(newer)], 'Kids Code')).toBe(newer)
    expect(suggested([link(newer), link(older)], 'Kids Code')).toBe(newer)
  })

  it('never prefers a newer document that is about something else', () => {
    expect(suggested([link('https://r.test/2020-01/kids-code-v1.pdf'), link('https://r.test/2026-01/broadcasting-code-v9.pdf')], 'Kids Code')).toBe('https://r.test/2020-01/kids-code-v1.pdf')
  })

  it('suggests nothing when no name is alike', () => {
    expect(suggested([link('https://r.test/annual-report-v2.pdf')], 'Kids Code')).toBeUndefined()
  })
})
