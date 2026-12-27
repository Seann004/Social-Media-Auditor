import { describe, expect, it } from 'vitest'
import { clicksTo, readingAge, sizeAndContrast } from '../../../../src/features/evidence/fixedMeasures.js'

/** The measures that replace an opinion. No AI. */
const SIMPLE = 'You can hide your posts. Go to your page. Tap the lock. Now only your friends can see you. '.repeat(8)
const LEGAL =
  'Notwithstanding any contractual stipulation regarding jurisdictional applicability, the organisation continuously processes identifiable information, including behavioural characteristics, communications metadata and approximate geographical positioning, in accordance with legitimate organisational interests and applicable regulatory obligations. '.repeat(4)
const MALAY = 'Anda boleh menyembunyikan siaran anda daripada orang yang tidak dikenali dengan menekan butang kunci pada halaman profil anda sendiri. '.repeat(8)

describe('the reading age of a text', () => {
  it('is low for simple sentences and above 14 for legal ones', () => {
    expect(readingAge(SIMPLE)).toBeLessThanOrEqual(10)
    expect(readingAge(LEGAL)).toBeGreaterThan(14)
  })
  it.each([
    ['a few words', 'Hide your posts from people you do not know.'],
    ['another language', MALAY],
    ['nothing', ''],
  ])('is not given for %s', (_what, text) => {
    expect(readingAge(text)).toBeNull()
  })
})

describe('the clicks to a page', () => {
  const links = new Map([['/', ['/settings', '/help']], ['/settings', ['/settings/privacy', '/']], ['/help', ['/settings/privacy']]])
  it('are the fewest from the start', () => {
    expect(clicksTo(links, '/', '/')).toBe(0)
    expect(clicksTo(links, '/', '/settings/privacy')).toBe(2)
  })
  it('are not given when no way is known', () => {
    expect(clicksTo(links, '/', '/settings/secret')).toBeNull()
  })
})

describe('two buttons', () => {
  const look = (width: number, color: string, background: string) => ({ width, height: 40, color, background })
  it('are compared by size and by the contrast of their text', () => {
    const found = sizeAndContrast(look(100, 'rgb(0, 0, 0)', 'rgb(255, 255, 255)'), look(50, 'rgb(119, 119, 119)', 'rgb(255, 255, 255)'))
    expect(found?.sizeRatio).toBe(0.5)
    expect(found?.contrastA).toBeCloseTo(21, 1)
    expect(found?.contrastB).toBeCloseTo(4.48, 1)
  })
  it('that are the same size have a ratio of 1', () => {
    const same = look(100, 'rgb(0, 0, 0)', 'rgb(255, 255, 255)')
    expect(sizeAndContrast(same, same)?.sizeRatio).toBe(1)
  })
  it('are not compared when a colour cannot be read', () => {
    expect(sizeAndContrast(look(1, 'transparent', 'rgb(0, 0, 0)'), look(1, 'rgb(0, 0, 0)', 'rgb(0, 0, 0)'))).toBeNull()
  })
})
