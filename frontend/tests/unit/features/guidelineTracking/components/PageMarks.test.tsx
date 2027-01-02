import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PageMarks from '../../../../../src/features/guidelineTracking/components/PageMarks'
import type { Mark } from '../../../../../src/features/guidelineTracking/marks'
import type { Caret } from '../../../../../src/features/guidelineTracking/types'

// Fractions that are exact in binary, so the percentages read back exactly.
const caret = (over: Partial<Caret> = {}): Caret => ({ side: 'before', page: 1, x: 0.25, y: 0.5, h: 0.0625, ...over })
const mark = (carets: Caret[]): Mark => ({ changeId: 9, type: 'modified', side: carets[0].side, rects: [], carets })

function show(marks: Mark[], activeId: number | null = null, activePart: number | null = null) {
  const [onSelect, onHover] = [vi.fn(), vi.fn()]
  const view = render(<div className="relative"><PageMarks marks={marks} activeId={activeId} activePart={activePart} onSelect={onSelect} onHover={onHover} /></div>)
  return { spot: () => view.container.querySelector<HTMLElement>('[data-caret="9"]'), container: view.container, onSelect, onHover }
}

describe('gap marks on a page', () => {
  it('draws a gap mark at its spot, as tall as its line', () => {
    const { spot } = show([mark([caret()])])
    expect(spot()?.style.left).toBe('25%')
    expect(spot()?.style.top).toBe('50%')
    expect(spot()?.style.height).toBe('6.25%')
  })

  it('is green in the older version, saying text was added there', () => {
    const { spot } = show([mark([caret()])])
    expect(screen.getByTitle('Text was added here in the newer version')).toBe(spot())
    expect(spot()?.querySelector('i')?.className).toContain('emerald')
  })

  it('is red in the newer version, saying text was removed there', () => {
    const { spot } = show([mark([caret({ side: 'after' })])])
    expect(screen.getByTitle('Text was removed here in the newer version')).toBe(spot())
    expect(spot()?.querySelector('i')?.className).toContain('rose')
  })

  it('picks its change when clicked', () => {
    const { spot, onSelect } = show([mark([caret()])])
    fireEvent.click(spot()!)
    expect(onSelect).toHaveBeenCalledWith(9)
  })

  it('stands out while its change is picked', () => {
    expect(show([mark([caret()])]).spot()).not.toHaveAttribute('data-selected')
    expect(show([mark([caret()])], 9).spot()).toHaveAttribute('data-selected')
  })

  it('gets a bar in the margin beside its line', () => {
    const { container } = show([mark([caret()])])
    expect(container.querySelectorAll('[data-bar="9"]')).toHaveLength(1)
  })
})

describe('pointing at a change', () => {
  const box = (over = {}) => ({ page: 1, x: 0.1, y: 0.25, w: 0.5, h: 0.0625, strong: false, ...over })
  const sentence: Mark = { changeId: 9, type: 'modified', side: 'after', rects: [box(), box({ x: 0.6, w: 0.1, strong: true })], carets: [] }

  // Two changed bits in one sentence, and a third that is only a gap mark here.
  const parts: Mark = { ...sentence, rects: [box(), box({ x: 0.6, w: 0.1, strong: true, part: 0 }), box({ x: 0.8, w: 0.1, strong: true, part: 1 })], carets: [caret({ side: 'after', part: 2 })] }
  const lit = (container: HTMLElement) => [...container.querySelectorAll('span, [data-caret]')].map((e) => e.className.includes('ring-1'))

  it('reports a changed bit with its number, and that the pointer left', () => {
    const { container, onHover, onSelect } = show([parts])
    const second = container.querySelectorAll('span')[1]
    fireEvent.mouseEnter(second)
    expect(onHover).toHaveBeenLastCalledWith(9, 1)
    fireEvent.mouseLeave(second)
    expect(onHover).toHaveBeenLastCalledWith(null)
    fireEvent.click(second)
    expect(onSelect).toHaveBeenCalledWith(9, 1)
  })

  it('reports a gap mark with the number of the words missing there', () => {
    const { spot, onHover } = show([parts])
    fireEvent.mouseEnter(spot()!)
    expect(onHover).toHaveBeenLastCalledWith(9, 2)
  })

  it('says nothing for the unchanged words around a change', () => {
    const { container, onHover } = show([parts])
    const plain = container.querySelector('[data-sentence]')!
    fireEvent.mouseEnter(plain)
    fireEvent.mouseEnter(plain.parentElement!)
    expect(onHover).not.toHaveBeenCalled()
    expect(plain.className).toContain('pointer-events-none')
  })

  it('lights only the bit with the number pointed at, and leaves the sentence plain', () => {
    const { container } = show([parts], 9, 1)
    expect(lit(container)).toEqual([false, true, false])
    expect(container.querySelector('[data-sentence]')!.className).not.toContain('ring')
  })

  it('lights only the gap mark when its words are pointed at in the other version', () => {
    expect(lit(show([parts], 9, 2).container)).toEqual([false, false, true])
  })

  it('lights the whole change when no single bit is pointed at, as after a step with the arrows', () => {
    expect(lit(show([parts], 9).container)).toEqual([true, true, true])
  })

  it('reports the change alone when an older server gave its words no number', () => {
    const { container, onHover } = show([sentence])
    fireEvent.mouseEnter(container.querySelector('span')!)
    expect(onHover).toHaveBeenLastCalledWith(9)
    expect(lit(show([sentence], 9).container)).toEqual([true])
  })

  it('reports a gap mark and a margin bar too', () => {
    const { container, spot, onHover } = show([mark([caret()])])
    for (const element of [spot()!, container.querySelector('[data-bar="9"]')!]) {
      onHover.mockClear()
      fireEvent.mouseEnter(element)
      expect(onHover).toHaveBeenCalledWith(9)
    }
  })

  it('outlines the sentence only while its change is active', () => {
    const outline = (active: number | null) => show([sentence], active).container.querySelector('[data-sentence]')!.className
    expect(outline(null)).not.toContain('ring')
    expect(outline(9)).toContain('ring')
  })
})
