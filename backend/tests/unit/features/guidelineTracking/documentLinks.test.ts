import { describe, expect, it } from 'vitest'
import { findDocuments, isNewerByName, rankDocuments, suggestDocument, type PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'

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

  it.each([
    ['a later title when the first link has none', ['', 'Guidelines 3/2022 v1'], 'Guidelines 3/2022 v1'],
    ['a later title when the first is only spaces', [' \n ', 'Guidelines 3/2022 v1'], 'Guidelines 3/2022 v1'],
    ['the first title of two', ['Guidelines 3/2022 v1', 'Download'], 'Guidelines 3/2022 v1'],
    ['the file name when no link has a title', ['', ''], 'guidelines_on_dark_patterns_in_social_media_en.pdf'],
  ])('names a PDF by %s', (_name, texts, label) => {
    expect(findDocuments(texts.map((text) => link(V1, text)), PAGE)).toEqual([{ url: V1, label }])
  })
})

describe('rankDocuments', () => {
  const tracked = { url: V1, label: 'Guidelines on dark patterns in social media' }
  const own = (label: string) => ({ url: 'https://regulator.test/a.pdf', label })

  it('keeps following the tracked document, and puts a new edition first among the others', () => {
    const report = { url: 'https://regulator.test/other.pdf', label: 'Annual report' }
    const next = { url: V2, label: 'Guidelines on deceptive design patterns in social media, version 2' }
    const listed = { url: V1, label: tracked.label }
    expect(rankDocuments([report, listed, next], tracked)).toEqual({ current: listed, others: [next, report], replacement: null })
  })

  it('names the one most like it when the tracked address is gone', () => {
    const moved = { url: 'https://regulator.test/files/2025/guidelines_on_dark_patterns_in_social_media_en.pdf', label: 'Read the guidelines' }
    expect(rankDocuments([{ url: 'https://regulator.test/press.pdf', label: 'Press release' }, moved], tracked)).toMatchObject({ current: null, replacement: moved })
  })

  it.each([
    ['Guidelines 05/2020 on consent under Regulation 2016/679', 'Guidelines 04/2026 on profiling under Regulation 2016/679'],
    ['Guidelines 05/2020 on children and consent', 'Guidelines 04/2026 on children and consent'],
    ['Code of practice on illegal harms', 'Code of practice on pornography services'],
  ])('does not take "%s" to be replaced by "%s"', (label, other) => {
    const docs = [{ url: 'https://regulator.test/b.pdf', label: other }]
    expect(rankDocuments(docs, own(label))).toEqual({ current: null, others: docs, replacement: null })
  })

  it.each([
    ['Guidelines 05/2020 on consent under Regulation 2016/679', 'Guidelines 05/2020 on consent under Regulation 2016/679, version 2.0, 4/05/2026'],
    ['Code of practice', 'Code of practice 2027'],
  ])('knows that "%s" can be replaced by "%s"', (label, next) => {
    expect(rankDocuments([{ url: 'https://regulator.test/b.pdf', label: next }], own(label)).replacement?.label).toBe(next)
  })

  it('puts a document with another number last', () => {
    const [apart, plain] = [{ url: 'https://regulator.test/b.pdf', label: 'Guidelines 04/2026 on children and consent' }, { url: 'https://regulator.test/c.pdf', label: 'Annual report' }]
    expect(rankDocuments([apart, plain], own('Guidelines 05/2020 on children and consent')).others).toEqual([plain, apart])
  })

  it('has no replacement when the page lists nothing like it', () => {
    expect(rankDocuments([{ url: 'https://regulator.test/press.pdf', label: 'Press release' }], tracked).replacement).toBeNull()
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

describe('isNewerByName: a name that says it is a later edition', () => {
  const at = (file: string, label: string, folder = '2024-01') => ({ url: `https://regulator.test/files/${folder}/${file}.pdf`, label })
  const CODE_1 = at('child_safety_code', 'Child safety code, version 1.0')
  const PLAIN = at('child_safety_code', 'Child safety code')
  const EDPB_V1 = { url: 'https://www.edpb.europa.eu/system/files/2022-03/edpb_03-2022_guidelines_on_dark_patterns_in_social_media_platform_interfaces_en.pdf', label: 'Guidelines 3/2022 v1' }
  const EDPB_V2 = { url: 'https://www.edpb.europa.eu/system/files/documents/2023-02/edpb_03-2022_guidelines_on_deceptive_design_patterns_in_social_media_platform_interfaces_v2_en_0.pdf', label: 'Guidelines 03/2022 - Version 2.0' }
  const LETTER = { url: 'https://www.edpb.europa.eu/sites/default/files/webform/public_consultation_reply/Comments_on_03-2022_Guidelines_final.pdf', label: 'View feedback' }

  it.each([
    [true, 'a later version', at('code', 'Child safety code, version 2.0'), CODE_1],
    [true, 'a later part of the version', at('code', 'Child safety code, version 1.1'), CODE_1],
    [true, 'a second version when the tracked one names none', at('child_safety_code_v2', 'Child safety code'), PLAIN],
    [false, 'a first version when the tracked one names none', at('child_safety_code_v1', 'Child safety code'), PLAIN],
    [true, 'a later year', at('code', 'Child safety code 2026'), at('code', 'Child safety code 2023')],
    [false, 'the same version', at('code_b', 'Child safety code, version 1.0'), CODE_1],
    [false, 'an earlier version, also with a later year', at('code', 'Child safety code, version 1.0, 2026'), at('code', 'Child safety code, version 2.0, 2023')],
    [false, 'only a later month in the address', at('child_safety_code_b', 'Child safety code', '2026-05'), PLAIN],
    [false, 'a draft', at('code', 'Child safety code, version 2.0 draft'), CODE_1],
    [false, 'another number', at('code', 'Guidelines 04/2024 on child safety, version 2.0'), at('code', 'Guidelines 03/2022 on child safety, version 1.0')],
    [false, 'another topic', at('reporting', 'Annual transparency report, version 2.0'), CODE_1],
    [true, 'the real second edition', EDPB_V2, EDPB_V1],
    [false, 'a real letter about it', LETTER, EDPB_V1],
  ])('is %s for %s', (expected, _, link, tracked) => {
    expect(isNewerByName(link, tracked)).toBe(expected)
  })
})
